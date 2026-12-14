import { useMutation, useQuery } from '@tanstack/react-query'
import { Brain, Keyboard, Mic, MicOff, Phone, PhoneOff, Play, ShieldAlert, ShieldCheck, UserRoundX } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { RiskBadge } from '@/components/bits'
import { api, type LiveCall, type ReportDetail, type RiskLabel, type RuleHit } from '@/lib/api'
import { useUtteranceRecorder, type Utterance } from '@/lib/mic'
import { cn } from '@/lib/utils'

/** The call signals the rules look for, in the order an attacker usually gets to them. */
const SIGNALS: { id: string; label: string }[] = [
  { id: 'R07', label: 'Caller not verified' },
  { id: 'R06', label: 'Asks to move or reset MFA' },
  { id: 'R05', label: 'Asks for a code or sign-in' },
  { id: 'R14', label: 'Asks to skip a check' },
  { id: 'R09', label: 'Pressure or deadline' },
]

const fmtNumber = (n: string) => n.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, '+1 $1 $2 $3')

export function LiveCallPanel({ stage = false }: { stage?: boolean }) {
  const call = useQuery({ queryKey: ['call'], queryFn: api.currentCall, refetchInterval: 5000 })
  const c = call.data ?? null
  const live = c && !c.ended_at ? c : null
  const [measured, setMeasured] = useState<{ callId: string; ms: number } | null>(null)
  const [typed, setTyped] = useState('')
  const [useMic, setUseMic] = useState(true)
  const busy = useRef(Promise.resolve())

  const send = (u: Utterance) => {
    const id = live?.id
    if (!id) return
    // keep lines in order even if one transcription is slower than the next
    busy.current = busy.current.then(async () => {
      try {
        const r = await api.callAudio(id, u.pcm, u.sampleRate, u.endedAt)
        if (r.alert) setMeasured({ callId: id, ms: Date.now() - u.endedAt })
        await call.refetch()
      } catch (e) {
        toast.error('Speech-to-text failed', { description: e instanceof Error ? e.message : String(e) })
      }
    })
  }
  const mic = useUtteranceRecorder({ onUtterance: send })

  const start = useMutation({
    mutationFn: async () => {
      void api.sttWarmup().catch(() => undefined) // loads Whisper while the phone rings
      const started = await api.startCall({})
      if (useMic) await mic.start()
      return started
    },
    onSuccess: () => call.refetch(),
    onError: (e) => toast.error('Could not start the call', { description: String(e) }),
  })
  const end = useMutation({
    mutationFn: (outcome: 'refused' | 'escalated' | 'completed') => api.endCall(live!.id, outcome),
    onSuccess: () => {
      mic.stop()
      void call.refetch()
    },
  })
  // backup: if the live caller can't get through, play the recorded attacker. Each sentence is
  // heard by the room AND sent through the very same speech-to-text path as a live voice.
  const [backup, setBackup] = useState(false)
  const playBackup = async () => {
    if (!live || backup) return
    if (mic.active) mic.stop() // otherwise the mic would hear the speakers and transcribe twice
    setBackup(true)
    try {
      for (const n of [1, 2, 3]) {
        const src = `/audio/backup_${n}.wav`
        const buf = await (await fetch(src)).arrayBuffer()
        const pcm = new Int16Array(buf.slice(44)) // 16 kHz mono WAV: skip the 44-byte header
        const a = new Audio(src)
        const ms = (pcm.length / 16000) * 1000
        // wait for the clip to finish, or for its length if the browser won't play sound
        await Promise.race([
          a.play().then(() => new Promise((r) => (a.onended = r))),
          new Promise((r) => setTimeout(r, ms + 300)),
        ]).catch(() => new Promise((r) => setTimeout(r, ms)))
        send({ pcm, sampleRate: 16000, endedAt: Date.now() })
        await new Promise((r) => setTimeout(r, 900))
      }
    } finally {
      setBackup(false)
    }
  }

  const typeLine = useMutation({
    mutationFn: (text: string) => api.callText(live!.id, text),
    onSuccess: () => {
      setTyped('')
      void call.refetch()
    },
  })

  // the mic follows the call: stop it when the call ends anywhere (another screen, a reset)
  const { active, stop } = mic
  useEffect(() => {
    if (!live && active) stop()
  }, [live, active, stop])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (typed.trim() && live) typeLine.mutate(typed.trim())
  }

  return (
    <div className={cn('flex h-full min-h-0 flex-col gap-3', stage && 'text-[15px]')}>
      <CallHeader call={c} stage={stage} />
      {/* the middle scrolls if it must, so the call buttons below always stay on screen (125% zoom) */}
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
        {c?.alert && <Warning call={c} measuredMs={measured?.callId === c.id ? measured.ms : null} stage={stage} />}
        {c?.ended_at && c.lines.length > 0 && <AiRead callId={c.id} matched={c.alert?.campaign_name} />}
        <Signals hits={c?.hits ?? []} active={!!c} />
        <Transcript call={c} stage={stage} speaking={mic.speaking} />
      </div>

      {/* controls: kept small so the projected view stays clean */}
      <div className="flex shrink-0 flex-col gap-2 border-t pt-3">
        {!live ? (
          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={() => start.mutate()} disabled={start.isPending} className="gap-2">
              <Phone className="size-4" /> {start.isPending ? 'Connecting…' : 'Answer a call'}
            </Button>
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <Switch checked={useMic} onCheckedChange={setUseMic} size="sm" /> microphone
            </label>
            {c?.ended_at && (
              <span className="text-xs text-muted-foreground">
                Last call: {c.outcome === 'refused' ? 'refused, caller told to expect a callback' : c.outcome}
              </span>
            )}
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              {mic.active ? (
                <Button variant="outline" size="sm" onClick={mic.stop} className="gap-1.5">
                  <MicOff className="size-3.5" /> Mic off
                </Button>
              ) : (
                <Button variant="outline" size="sm" onClick={() => void mic.start()} className="gap-1.5">
                  <Mic className="size-3.5" /> Mic on
                </Button>
              )}
              {mic.active && <LevelMeter level={mic.level} speaking={mic.speaking} />}
              {mic.active && (
                <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Switch checked={mic.pushToTalk} onCheckedChange={mic.setPushToTalk} size="sm" /> push to talk
                </label>
              )}
              {mic.active && mic.pushToTalk && (
                <Button
                  size="sm"
                  variant="secondary"
                  onPointerDown={() => mic.hold(true)}
                  onPointerUp={() => mic.hold(false)}
                  onPointerLeave={() => mic.hold(false)}
                  className="select-none"
                >
                  Hold to talk
                </Button>
              )}
              <Button size="sm" variant="ghost" onClick={() => void playBackup()} disabled={backup} className="gap-1.5 text-muted-foreground">
                <Play className="size-3.5" /> {backup ? 'Playing backup call…' : 'Backup call'}
              </Button>
              <span className="ml-auto flex gap-2">
                <Button size="sm" variant="destructive" onClick={() => end.mutate('refused')} className="gap-1.5">
                  <PhoneOff className="size-3.5" /> Refuse, verify by callback
                </Button>
                <Button size="sm" variant="outline" onClick={() => end.mutate('completed')}>
                  End call
                </Button>
              </span>
            </div>
            {mic.error && <p className="text-xs text-risk-critical">Microphone: {mic.error}. Type the caller's words below.</p>}
            <form onSubmit={submit} className="flex gap-2">
              <Keyboard className="mt-2 size-4 shrink-0 text-muted-foreground" aria-hidden />
              <Input
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                placeholder="Fallback: type what the caller says, then Enter"
                className="h-8 text-sm"
                aria-label="Type what the caller says"
              />
            </form>
          </>
        )}
      </div>
    </div>
  )
}

function CallHeader({ call, stage }: { call: LiveCall | null; stage: boolean }) {
  const live = call && !call.ended_at
  const compliance = useQuery({ queryKey: ['compliance'], queryFn: api.compliance })
  const region = compliance.data?.regions.find((r) => r.id === compliance.data?.active)
  return (
    <div className="flex items-start gap-3">
      <span
        className={cn(
          'mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full border',
          live ? 'animate-pulse border-risk-critical/50 bg-risk-critical/10 text-risk-critical' : 'text-muted-foreground',
        )}
      >
        <Phone className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className={cn('font-semibold', stage && 'text-lg')}>
          {live ? 'Live call · help desk' : call ? 'Call ended' : 'No call yet'}
        </p>
        {call ? (
          <p className="text-sm text-muted-foreground">
            Says they are{' '}
            <span className="font-medium text-foreground">
              {call.claimed ? `${call.claimed.name} (${call.claimed.dept})` : 'not said yet'}
            </span>{' '}
            · caller ID <span className="font-mono">{fmtNumber(call.caller_number)}</span>
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">Calls are transcribed on this machine. Audio is never stored.</p>
        )}
        {live && region && (
          <p className="mt-1 line-clamp-2 text-xs text-muted-foreground italic" title={region.name}>
            Caller heard: “{region.transcription_notice}”
          </p>
        )}
      </div>
      {call && (
        <Badge variant="outline" className="gap-1 border-risk-critical/40 text-risk-critical">
          <UserRoundX className="size-3" /> not verified
        </Badge>
      )}
    </div>
  )
}

function Warning({ call, measuredMs, stage }: { call: LiveCall; measuredMs: number | null; stage: boolean }) {
  const a = call.alert!
  const secs = measuredMs ?? (a.stt_ms != null && a.check_ms != null ? a.stt_ms + a.check_ms : null)
  if (call.ended_at)
    return (
      <div role="status" className="shrink-0 rounded-xl border-2 border-risk-critical bg-risk-critical/12 px-4 py-2.5">
        <p className={cn('flex items-center gap-2 font-bold text-risk-critical', stage ? 'text-lg' : 'text-base')}>
          <ShieldAlert className="size-5" /> Warned: don't reset, verify by callback
        </p>
        <p className="text-sm">
          Matched the “{a.campaign_name}” attack{secs != null ? ` · warned in ${(secs / 1000).toFixed(1)} s` : ''} · no AI model on this path
        </p>
      </div>
    )
  return (
    <div
      role="alert"
      className="animate-in zoom-in-95 fade-in shrink-0 rounded-xl border-2 border-risk-critical bg-risk-critical/12 p-4 duration-300"
    >
      <div className="flex items-center gap-2 text-risk-critical">
        <ShieldAlert className={cn('size-5', stage && 'size-7')} />
        <span className={cn('font-bold tracking-tight', stage ? 'text-2xl' : 'text-lg')}>Don't reset. Verify by callback.</span>
      </div>
      <p className={cn('mt-1.5 font-medium', stage && 'text-base')}>
        This call matches an active attack: <span className="underline underline-offset-4">{a.campaign_name}</span>.
      </p>
      {a.evidence?.[0] && <p className="mt-1 text-sm italic text-muted-foreground">Trigger: “{a.evidence[0]}”</p>}
      <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 font-mono text-xs text-muted-foreground">
        {measuredMs != null && (
          <span className="font-sans text-sm font-semibold text-foreground">
            Warned {(measuredMs / 1000).toFixed(1)} s after the caller finished the sentence
          </span>
        )}
        {a.stt_ms != null && <span>speech-to-text {Math.round(a.stt_ms)} ms</span>}
        {a.check_ms != null && <span>rules + campaign check {a.check_ms} ms</span>}
        <span>no AI model on this path</span>
      </p>
    </div>
  )
}

function Signals({ hits, active }: { hits: RuleHit[]; active: boolean }) {
  const lit = new Map(hits.map((h) => [h.rule_id, h]))
  return (
    <div className="flex shrink-0 flex-wrap gap-1.5" aria-label="Signals heard on this call">
      {SIGNALS.map((s) => {
        const h = lit.get(s.id)
        return (
          <span
            key={s.id}
            title={h?.evidence}
            className={cn(
              'flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition-all duration-500',
              h
                ? 'border-risk-critical/50 bg-risk-critical/12 font-medium text-risk-critical'
                : 'text-muted-foreground opacity-60',
              !active && 'opacity-40',
            )}
          >
            {h ? <ShieldAlert className="size-3" /> : <ShieldCheck className="size-3" />} {s.label}
          </span>
        )
      })}
    </div>
  )
}

function Transcript({ call, stage, speaking }: { call: LiveCall | null; stage: boolean; speaking: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  const n = call?.lines.length ?? 0
  useEffect(() => {
    // scroll only the transcript itself: scrollIntoView would also scroll the panel and push the warning out of view
    const el = box.current
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  }, [n])
  const trigger = call?.alert?.line_seq
  return (
    <div ref={box} className="min-h-[4.5rem] flex-1 overflow-y-auto rounded-lg border bg-muted/30 p-3">
      {!call?.lines.length && (
        <p className="text-sm text-muted-foreground">{call && !call.ended_at ? 'Listening…' : 'The transcript will appear here.'}</p>
      )}
      <ol className="flex flex-col gap-2">
        {call?.lines.map((l) => (
          <li
            key={l.seq}
            className={cn(
              'animate-in fade-in slide-in-from-bottom-1 rounded-md px-2 py-1 duration-300',
              l.seq === trigger && 'bg-risk-critical/12 ring-1 ring-risk-critical/40',
            )}
          >
            <span className={cn('leading-snug', stage ? 'text-base' : 'text-sm')}>{l.text}</span>
            <span className="ml-2 font-mono text-[10px] text-muted-foreground">
              {l.source === 'speech' ? `heard · ${Math.round(l.stt_ms ?? 0)} ms` : 'typed'}
            </span>
          </li>
        ))}
        {speaking && call && !call.ended_at && (
          <li className="px-2 text-sm text-muted-foreground">
            <span className="animate-pulse">● speaking…</span>
          </li>
        )}
      </ol>
    </div>
  )
}

function LevelMeter({ level, speaking }: { level: number; speaking: boolean }) {
  return (
    <span className="flex h-4 w-20 items-center overflow-hidden rounded-full bg-muted" aria-label="Microphone level">
      <span
        className={cn('h-full rounded-full transition-[width] duration-75', speaking ? 'bg-risk-critical' : 'bg-primary/60')}
        style={{ width: `${Math.round(level * 100)}%` }}
      />
    </span>
  )
}

const INTENT: Record<string, string> = {
  credential_harvest: 'credential harvest',
  mfa_reset_fraud: 'MFA reset fraud',
  payment_fraud: 'payment fraud',
  callback_phishing: 'callback phishing',
  malware_delivery: 'malware delivery',
  impersonation: 'impersonation',
  benign: 'nothing suspicious',
  unclear: 'unclear',
}

/** After the call: the AI path reads the whole transcript (seconds with Claude) and links it. */
function AiRead({ callId, matched }: { callId: string; matched?: string }) {
  const q = useQuery({
    queryKey: ['report', callId],
    queryFn: () => api.report(callId),
    retry: 3,
    refetchInterval: (query) => {
      const d = query.state.data as ReportDetail | undefined
      return !d || d.assessment.status === 'pending_model' ? 1500 : false
    },
  })
  const a = q.data?.assessment
  const reading = !a || a.status === 'pending_model'
  const ok = a && (a.llm_status === 'ok' || a.llm_status === 'retried_ok') && a.llm
  return (
    <div className="animate-in fade-in shrink-0 rounded-lg border border-sky-500/40 bg-sky-500/6 p-3 text-sm duration-300">
      <p className="flex items-center gap-2 font-semibold">
        <Brain className="size-4 text-sky-600 dark:text-sky-400" />
        {reading ? 'AI is reading the whole call…' : ok ? 'AI read of the call' : 'AI read unavailable here: the rules decided'}
        {a && !reading && <RiskBadge risk={a.final_risk as RiskLabel} className="ml-auto" />}
      </p>
      {reading && <p className="mt-1 animate-pulse text-xs text-muted-foreground">The warning already happened on the fast path; this is the slower, deeper read.</p>}
      {ok && a.llm && (
        <div className="mt-1.5 grid gap-1">
          <p>{a.llm.summary}</p>
          <p className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
            <span>
              Intent: <span className="font-medium text-foreground">{INTENT[a.llm.intent] ?? a.llm.intent}</span>
            </span>
            {a.llm.pretext && (
              <span>
                Cover story: <span className="font-medium text-foreground">{a.llm.pretext}</span>
              </span>
            )}
            {(matched || q.data?.campaign_id) && (
              <span>
                Part of: <span className="font-medium text-foreground">{matched ? `the “${matched}” attack` : q.data?.campaign_id}</span>
              </span>
            )}
          </p>
        </div>
      )}
    </div>
  )
}
