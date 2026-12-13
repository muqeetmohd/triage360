import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Microphone -> one chunk of 16-bit PCM per spoken sentence.
 *
 * Audio is captured in the browser and cut at natural pauses (a simple energy-based voice
 * detector), so each chunk is a whole sentence and the server can transcribe it straight away.
 * Push-to-talk mode skips the detector: whatever is said while the button is held is one chunk.
 * Nothing is recorded to disk, here or on the server.
 */

export interface Utterance {
  pcm: Int16Array
  sampleRate: number
  endedAt: number // epoch ms when the speaker stopped (used to time "words spoken -> warning shown")
}

interface Options {
  onUtterance: (u: Utterance) => void
  silenceMs?: number // pause that ends a sentence
  maxMs?: number // force a cut so a long run-on still gets checked
}

const WORKLET = `
class Tap extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0] && inputs[0][0]
    if (ch) this.port.postMessage(ch.slice(0))
    return true
  }
}
registerProcessor('t360-tap', Tap)
`

function toPcm16(chunks: Float32Array[]): Int16Array {
  const n = chunks.reduce((a, c) => a + c.length, 0)
  const out = new Int16Array(n)
  let i = 0
  for (const c of chunks) {
    for (let j = 0; j < c.length; j++) {
      const v = Math.max(-1, Math.min(1, c[j]))
      out[i++] = v < 0 ? v * 0x8000 : v * 0x7fff
    }
  }
  return out
}

export function useUtteranceRecorder({ onUtterance, silenceMs = 650, maxMs = 8000 }: Options) {
  const [active, setActive] = useState(false)
  const [speaking, setSpeaking] = useState(false)
  const [level, setLevel] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [pushToTalk, setPushToTalk] = useState(false)

  const ctxRef = useRef<AudioContext | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const cb = useRef(onUtterance)
  useEffect(() => {
    cb.current = onUtterance
  }, [onUtterance])

  // detector state lives in refs: it changes every few milliseconds
  const st = useRef({
    chunks: [] as Float32Array[],
    preroll: [] as Float32Array[],
    inSpeech: false,
    speechMs: 0,
    silenceMs: 0,
    totalMs: 0,
    noise: 0.004,
    held: false,
    ptt: false,
    lastLevelAt: 0,
  })

  const flush = useCallback((rate: number) => {
    const s = st.current
    const chunks = s.chunks
    const speechMs = s.speechMs
    s.chunks = []
    s.inSpeech = false
    s.speechMs = 0
    s.silenceMs = 0
    s.totalMs = 0
    setSpeaking(false)
    if (speechMs < 300 || !chunks.length) return
    cb.current({ pcm: toPcm16(chunks), sampleRate: rate, endedAt: Date.now() })
  }, [])

  const start = useCallback(async () => {
    setError(null)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: false, noiseSuppression: true, autoGainControl: true },
      })
      let ctx: AudioContext
      try {
        ctx = new AudioContext({ sampleRate: 16000 })
      } catch {
        ctx = new AudioContext() // the server resamples if the browser refuses 16 kHz
      }
      const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }))
      await ctx.audioWorklet.addModule(url)
      URL.revokeObjectURL(url)
      const src = ctx.createMediaStreamSource(stream)
      const node = new AudioWorkletNode(ctx, 't360-tap')
      const mute = ctx.createGain()
      mute.gain.value = 0
      src.connect(node).connect(mute).connect(ctx.destination)

      const rate = ctx.sampleRate
      node.port.onmessage = (e: MessageEvent<Float32Array>) => {
        const frame = e.data
        const s = st.current
        const ms = (frame.length / rate) * 1000
        let sum = 0
        for (let i = 0; i < frame.length; i++) sum += frame[i] * frame[i]
        const rms = Math.sqrt(sum / frame.length)
        const now = performance.now()
        if (now - s.lastLevelAt > 80) {
          s.lastLevelAt = now
          setLevel(Math.min(1, rms * 12))
        }

        if (s.ptt) {
          if (s.held) {
            s.chunks.push(frame)
            s.speechMs += ms
          }
          return
        }

        const threshold = Math.max(0.012, s.noise * 3)
        const voiced = rms > threshold
        if (!voiced && !s.inSpeech) s.noise = s.noise * 0.995 + rms * 0.005 // track the room's background level

        if (!s.inSpeech) {
          s.preroll.push(frame)
          if (s.preroll.length > Math.ceil(300 / ms)) s.preroll.shift()
          if (voiced) {
            s.inSpeech = true
            s.chunks = [...s.preroll]
            s.preroll = []
            s.speechMs = ms
            s.silenceMs = 0
            s.totalMs = 0
            setSpeaking(true)
          }
          return
        }
        s.chunks.push(frame)
        s.totalMs += ms
        if (voiced) {
          s.speechMs += ms
          s.silenceMs = 0
        } else {
          s.silenceMs += ms
        }
        if (s.silenceMs >= silenceMs || s.totalMs >= maxMs) flush(rate)
      }

      ctxRef.current = ctx
      streamRef.current = stream
      setActive(true)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Microphone unavailable')
      setActive(false)
    }
  }, [flush, silenceMs, maxMs])

  const stop = useCallback(() => {
    const ctx = ctxRef.current
    if (ctx) flush(ctx.sampleRate)
    streamRef.current?.getTracks().forEach((t) => t.stop())
    void ctxRef.current?.close()
    ctxRef.current = null
    streamRef.current = null
    setActive(false)
    setSpeaking(false)
    setLevel(0)
  }, [flush])

  useEffect(() => () => stop(), [stop])

  useEffect(() => {
    st.current.ptt = pushToTalk
  }, [pushToTalk])

  /** Push-to-talk: hold to record one chunk, release to send it. */
  const hold = useCallback((down: boolean) => {
    const s = st.current
    const ctx = ctxRef.current
    if (!ctx) return
    if (down) {
      s.held = true
      s.chunks = []
      s.speechMs = 0
      setSpeaking(true)
    } else if (s.held) {
      s.held = false
      flush(ctx.sampleRate)
    }
  }, [flush])

  return { active, speaking, level, error, start, stop, pushToTalk, setPushToTalk, hold }
}
