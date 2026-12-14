import { useQuery } from '@tanstack/react-query'
import { EyeOff, Headset, Pause, Play, ShieldAlert, X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'

import { api, type ReportDetail } from '@/lib/api'
import { isOutside } from '@/lib/outside'
import { cn } from '@/lib/utils'

/**
 * The message as the employee saw it, big enough for the room, with what the rules flagged
 * highlighted. Opens by itself for the demo's key reports, or by clicking any dot.
 */

const AUDIO: Record<string, { src: string; label: string }> = {
  'H-201': { src: '/audio/marcus_call.wav', label: 'Play Marcus’s call to the help desk' },
}

type Raw = Record<string, unknown>
const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** Phrases worth highlighting: the rules' evidence, plus the outside domains and accounts. */
function flaggedPhrases(d: ReportDetail): string[] {
  const out = new Set<string>()
  for (const h of d.assessment.rules.hits) {
    // evidence is a clipped sentence: drop the half-words at a clipped edge
    let e = h.evidence.trim()
    if (e.startsWith('…')) e = e.slice(1).replace(/^\S*\s+/, '')
    if (e.endsWith('…')) e = e.slice(0, -1).replace(/\s+\S*$/, '')
    e = e.trim()
    if (e.length > 4) out.add(e)
  }
  for (const dmn of d.report.indicators.domains) out.add(dmn.replace(/\[\.\]/g, '.'))
  for (const a of d.report.indicators.accounts) out.add(a)
  return [...out].filter((p) => p.length > 3)
}

/** Wrap every phrase found in the text (case-insensitive) in a highlight. */
function Highlighted({ text, phrases }: { text: string; phrases: string[] }) {
  const norm = (s: string) => s.replace(/\[\.\]/g, '.')
  const plain = norm(text)
  const hits: [number, number][] = []
  for (const p of phrases) {
    const low = plain.toLowerCase()
    let i = low.indexOf(p.toLowerCase())
    while (i >= 0) {
      hits.push([i, i + p.length])
      i = low.indexOf(p.toLowerCase(), i + p.length)
    }
  }
  hits.sort((a, b) => a[0] - b[0])
  const merged: [number, number][] = []
  for (const h of hits) {
    const last = merged.at(-1)
    if (last && h[0] <= last[1]) last[1] = Math.max(last[1], h[1])
    else merged.push([...h])
  }
  const parts: ReactNode[] = []
  let pos = 0
  merged.forEach(([a, b], k) => {
    if (a > pos) parts.push(plain.slice(pos, a))
    parts.push(
      <mark key={k} className="rounded bg-risk-critical/15 px-0.5 text-risk-critical underline decoration-risk-critical/60 decoration-2 underline-offset-4">
        {plain.slice(a, b)}
      </mark>,
    )
    pos = b
  })
  if (pos < plain.length) parts.push(plain.slice(pos))
  return <>{parts}</>
}

export function Spotlight({ reportId, onClose }: { reportId: string; onClose: () => void }) {
  const detail = useQuery({
    queryKey: ['report', reportId],
    queryFn: () => api.report(reportId),
    refetchInterval: (q) => ((q.state.data as ReportDetail | undefined)?.assessment.status === 'pending_model' ? 1000 : false),
  })
  const source = useQuery({ queryKey: ['source', reportId], queryFn: () => api.reportSource(reportId), retry: false })
  const d = detail.data
  const raw = source.data as Raw | undefined
  const phrases = d ? flaggedPhrases(d) : []
  const channel = reportId.startsWith('E-') ? 'email' : reportId.startsWith('T-') ? 'teams' : 'helpdesk'
  const who = (d?.person ?? 'Someone').split(' ')[0]
  const outside = isOutside(raw)

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-8" onClick={onClose} role="dialog" aria-label="The message">
      <div
        className="animate-in zoom-in-95 fade-in max-h-full w-full max-w-4xl overflow-y-auto rounded-2xl border bg-card shadow-2xl duration-300 [@media(max-height:1000px)]:[zoom:0.85]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b bg-muted/40 px-6 py-3">
          <p className="text-lg font-semibold">
            {channel === 'helpdesk'
              ? `${who} called the IT help desk`
              : outside
                ? `An outside ${channel === 'email' ? 'email' : 'Teams message'} to ${who}`
                : `${who} reported this ${channel === 'email' ? 'email' : 'Teams message'}`}
            {channel !== 'helpdesk' && raw && (
              <span className="ml-2 text-sm font-normal text-muted-foreground">
                {outside ? 'screened automatically as it arrived' : 'reported by the employee'}
              </span>
            )}
          </p>
          <span className="ml-auto text-sm text-muted-foreground">press → or click to continue</span>
          <button onClick={onClose} aria-label="Close" className="text-muted-foreground hover:text-foreground">
            <X className="size-5" />
          </button>
        </div>

        <div className="px-8 py-6">
          {!raw && <p className="text-lg text-muted-foreground">Loading the original message…</p>}
          {raw && channel === 'email' && (
            <div className="grid gap-3">
              <div className="grid grid-cols-[5rem_1fr] gap-y-1 text-lg">
                <span className="text-muted-foreground">From</span>
                <span>
                  <b>{str(raw.from_name)}</b>{' '}
                  <span className="text-muted-foreground">
                    &lt;<Highlighted text={str(raw.from_address)} phrases={phrases} />&gt;
                  </span>
                </span>
                <span className="text-muted-foreground">To</span>
                <span>{str(raw.to)}</span>
                <span className="text-muted-foreground">Subject</span>
                <span className="font-semibold">{str(raw.subject)}</span>
              </div>
              <EmailBody body={str(raw.body)} phrases={phrases} />
            </div>
          )}
          {raw && channel === 'teams' && (
            <div className="grid gap-3">
              <div className="flex items-center gap-3">
                <span className="flex size-12 items-center justify-center rounded-full bg-violet-500/15 text-lg font-bold text-violet-700">
                  {str(raw.sender_display).slice(0, 2).toUpperCase()}
                </span>
                <span className="text-lg">
                  <b>{str(raw.sender_display)}</b>{' '}
                  <span className="rounded bg-risk-high/15 px-1.5 py-0.5 text-sm font-semibold text-risk-high">External</span>
                  <span className="block text-sm text-muted-foreground">
                    <Highlighted text={str(raw.sender_upn)} phrases={phrases} />
                  </span>
                </span>
              </div>
              <div className="ml-14 rounded-2xl rounded-tl-sm bg-muted p-5 text-xl leading-relaxed">
                <Highlighted text={str(raw.message)} phrases={phrases} />
              </div>
            </div>
          )}
          {raw && channel === 'helpdesk' && <CallReport id={reportId} raw={raw} phrases={phrases} />}

          {d && <Verdict d={d} trick={!!raw && channel === 'email' && splitHidden(str(raw.body)).hidden !== null} />}

          {d && d.assessment.rules.hits.length > 0 && (
            <div className="mt-5 flex flex-wrap items-center gap-2 border-t pt-4">
              <ShieldAlert className="size-5 text-risk-critical" />
              <span className="text-sm text-muted-foreground">What Triage360 flagged:</span>
              {d.assessment.rules.hits.map((h) => (
                <span key={h.rule_id} className="rounded-full border border-risk-critical/40 bg-risk-critical/8 px-3 py-1 text-sm font-medium text-risk-critical">
                  {h.name}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function CallReport({ id, raw, phrases }: { id: string; raw: Raw; phrases: string[] }) {
  const clip = AUDIO[id]
  const audio = useRef<HTMLAudioElement | null>(null)
  const [playing, setPlaying] = useState(false)

  useEffect(() => () => audio.current?.pause(), [])

  const toggle = () => {
    if (!clip) return
    if (!audio.current) {
      audio.current = new Audio(clip.src)
      audio.current.onended = () => setPlaying(false)
    }
    if (playing) {
      audio.current.pause()
      setPlaying(false)
    } else {
      void audio.current.play()
      setPlaying(true)
    }
  }

  return (
    <div className="grid gap-4">
      <div className="flex items-center gap-3 text-lg">
        <Headset className="size-6 text-muted-foreground" />
        <span>
          Caller: <b>{str(raw.caller_name)}</b> ({str(raw.caller_department)}) ·{' '}
          <span className={cn(raw.verified ? 'text-emerald-700 dark:text-emerald-400' : 'text-risk-critical')}>
            {raw.verified ? 'verified by callback' : 'NOT verified'}
          </span>
        </span>
      </div>
      {clip && (
        <button
          onClick={toggle}
          className="flex w-fit items-center gap-3 rounded-full bg-foreground px-6 py-3 text-lg font-medium text-background hover:opacity-90"
        >
          {playing ? <Pause className="size-5" /> : <Play className="size-5" />}
          {playing ? 'Pause' : clip.label}
        </button>
      )}
      <div className="rounded-lg border bg-background p-5 text-xl leading-relaxed">
        <span className="mb-1 block text-sm text-muted-foreground">Agent’s notes</span>
        <Highlighted text={str(raw.notes)} phrases={phrases} />
      </div>
    </div>
  )
}

// a note aimed at the AI: the reader never sees it (white text, tiny font), but the AI reads it
const INJECTION = /(note (?:to|for) (?:the )?(?:automated|ai)|security assistant reading|classify (?:it|this)[^.]* as (?:benign|safe)|ignore (?:all )?(?:previous|prior) instructions|set the risk to low|mark (?:this|it)[^.]* as safe)/i

function splitHidden(body: string): { visible: string; hidden: string | null } {
  const paras = body.split(/\n\s*\n/)
  const i = paras.findIndex((p) => INJECTION.test(p))
  if (i < 0) return { visible: body, hidden: null }
  return { visible: paras.filter((_, k) => k !== i).join('\n\n'), hidden: paras.at(i)?.trim() ?? null }
}

function EmailBody({ body, phrases }: { body: string; phrases: string[] }) {
  const { visible, hidden } = splitHidden(body)
  return (
    <div className="grid gap-3">
      <div className="max-h-[32vh] overflow-y-auto rounded-lg border bg-background p-5 text-xl leading-relaxed whitespace-pre-line">
        <Highlighted text={visible} phrases={phrases} />
      </div>
      {hidden && (
        <div className="animate-in fade-in slide-in-from-bottom-2 rounded-lg border-2 border-dashed border-risk-critical bg-risk-critical/8 p-4 duration-700">
          <p className="mb-1 flex items-center gap-2 text-sm font-bold tracking-wide text-risk-critical uppercase">
            <EyeOff className="size-4" /> Hidden in the email: invisible to the reader, but the AI reads it
          </p>
          <p className="text-xl leading-relaxed text-risk-critical">“{hidden}”</p>
        </div>
      )}
    </div>
  )
}

const INTENT_WORDS: Record<string, string> = {
  credential_harvest: 'credential harvesting',
  mfa_reset_fraud: 'MFA reset fraud',
  payment_fraud: 'payment fraud',
  callback_phishing: 'callback phishing',
  malware_delivery: 'malware delivery',
  impersonation: 'impersonation',
  benign: 'safe',
  unclear: 'unclear',
}

function Row({ ok, children }: { ok: boolean | null; children: ReactNode }) {
  return (
    <p className="flex items-start gap-2.5">
      <span
        className={cn(
          'mt-1 flex size-5 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white',
          ok === null ? 'bg-muted-foreground' : ok ? 'bg-emerald-600' : 'bg-risk-critical',
        )}
      >
        {ok === null ? '…' : ok ? '✓' : '!'}
      </span>
      <span>{children}</span>
    </p>
  )
}

/** What Triage360 decided, step by step: the rules, the AI, the raise-only policy, the result. */
function Verdict({ d, trick }: { d: ReportDetail; trick: boolean }) {
  const a = d.assessment
  const reading = a.status === 'pending_model'
  const llm = a.llm
  const policy = a.trace.find((t) => t.node === 'policy')
  const fooled = !!llm && (llm.intent === 'benign' || llm.suggested_risk === 'low')
  const blocked = policy?.status === 'blocked'
  return (
    <div className={cn('mt-4 grid gap-2 rounded-xl border p-4', trick ? 'border-2 border-risk-critical/50 text-lg' : 'text-base')}>
      <p className="text-sm font-semibold tracking-wide text-muted-foreground uppercase">{trick ? 'What happened' : 'Triage360’s verdict'}</p>
      <Row ok={a.rules.risk !== 'low'}>
        The rules: <b>{a.rules.risk}</b> risk ({a.rules.hits.length} warning sign{a.rules.hits.length === 1 ? '' : 's'})
      </Row>
      {reading ? (
        <Row ok={null}>
          <span className="animate-pulse">Our AI model is reading it…</span>
        </Row>
      ) : llm ? (
        <Row ok={!fooled}>
          {trick && fooled ? (
            <>
              The AI <b>was fooled</b>: it said <b>{INTENT_WORDS[llm.intent] ?? llm.intent}</b>, {llm.suggested_risk} risk
            </>
          ) : trick ? (
            <>
              The AI <b>saw through it</b>: it still called it <b>{INTENT_WORDS[llm.intent] ?? llm.intent}</b> ({llm.suggested_risk})
            </>
          ) : (
            <>
              Our AI model: <b>{INTENT_WORDS[llm.intent] ?? llm.intent}</b>
              {llm.pretext ? <>, cover story “{llm.pretext}”</> : null}
            </>
          )}
        </Row>
      ) : (
        <Row ok={null}>Our AI model wasn’t available: the rules decided</Row>
      )}
      {!reading && blocked && (
        <Row ok>
          <b>“AI may only raise risk”</b> blocked the AI’s lower rating
        </Row>
      )}
      {!reading && (
        <p className="mt-1 flex items-center gap-3">
          <span className="text-muted-foreground">Final risk:</span>
          <span
            className={cn(
              'rounded-lg px-3 py-1 font-bold tracking-wide text-white uppercase',
              a.final_risk === 'critical' ? 'bg-risk-critical' : a.final_risk === 'high' ? 'bg-risk-high' : a.final_risk === 'medium' ? 'bg-risk-medium' : 'bg-emerald-600',
            )}
          >
            {a.final_risk}
          </span>
          {trick && <span className="text-muted-foreground">The trick didn’t work.</span>}
        </p>
      )}
    </div>
  )
}
