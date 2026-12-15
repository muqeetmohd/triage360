import { Maximize2, Minimize2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { api, type TraceStep } from '@/lib/api'
import type { LiveEvent } from '@/lib/events'
import { cn } from '@/lib/utils'

/**
 * The architecture, alive. Same shape as the architecture diagram in the proposal and slides:
 * a fast rules path on the left (it drives the live help-desk warning and never waits for the AI)
 * and a fenced AI zone on the right whose output only counts after checks and the raise-only
 * policy. Each box lights up, and the arrows into it run, as a report passes through, using the
 * trace the backend records for every report.
 */

type Status = 'pass' | 'raised' | 'blocked' | 'trimmed' | 'alert' | 'fallback' | 'skipped' | 'running'
interface StageState {
  status: Status
  detail: string
  ref?: string
  at: number
}
type Step = [stage: string, status: Status, detail: string, ref?: string]
interface Play {
  steps: Step[]
  gap: number
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const SOURCE: Record<string, string> = { email: 'email_src', helpdesk: 'helpdesk_src', teams: 'teams_src' }

/** What each live event means for the architecture. Pure, apart from fetching a report's trace. */
function stepsFor(ev: LiveEvent): Play | Promise<Play> | null {
  const id = typeof ev.id === 'string' ? ev.id : undefined
  switch (ev.type) {
    case 'report':
      return {
        gap: 260,
        steps: [
          [SOURCE[String(ev.channel)] ?? 'email_src', 'pass', `${ev.channel} report ${id}`, id],
          ['adapter', 'pass', 'normalised and masked', id],
          ['rules', ev.risk === 'low' ? 'pass' : 'raised', `rules say ${ev.risk}`, id],
          ['model', 'running', 'queued for the model', id],
        ],
      }
    case 'model_started':
      return { gap: 0, steps: [['model', 'running', `reading ${id}…`, id]] }
    case 'assessment':
      if (!id) return null
      return api
        .report(id)
        .then((d): Play => {
          const want = ['model', 'schema', 'grounding', 'policy', 'queue']
          const steps = d.assessment.trace
            .filter((t: TraceStep) => want.includes(t.node))
            // the evidence check dropping a made-up quote is the check working, not a failure
            .map((t: TraceStep): Step => [t.node, (t.node === 'grounding' && t.status === 'blocked' ? 'trimmed' : t.status) as Status, t.detail, id])
          return { gap: 280, steps: steps.length ? steps : [['model', 'pass', `assessed: ${ev.risk}`, id]] }
        })
        .catch(() => ({ gap: 0, steps: [] }))
    case 'campaign':
      return {
        gap: 260,
        steps: [['linker', ev.new ? 'raised' : 'pass', `${ev.new ? 'new attack' : 'updated'}: ${ev.name} (${ev.risk})`, String(ev.id)]],
      }
    case 'call': {
      if (ev.event === 'started') return { gap: 0, steps: [['helpdesk_src', 'running', 'live call answered']] }
      if (ev.event !== 'line') return null
      const hits = (ev.hits as { rule_id: string }[] | undefined) ?? []
      const ref = String(ev.call_id)
      return {
        gap: 150,
        steps: [
          ['helpdesk_src', 'pass', 'live call: sentence heard', ref],
          ['adapter', 'pass', 'masked before anything is stored', ref],
          ['rules', hits.length > 1 ? 'raised' : 'pass', `${hits.length} call signal${hits.length === 1 ? '' : 's'}`, ref],
          ['helpdesk_check', 'pass', 'checked against active attacks', ref],
        ],
      }
    }
    case 'helpdesk_alert': {
      const ref = String(ev.report_id)
      return {
        gap: 150,
        steps: [
          ['helpdesk_check', 'alert', `matches ${ev.campaign_name}`, ref],
          ['helpdesk_console', 'alert', "Don't reset. Verify by callback.", ref],
          ['audit', 'pass', 'alert recorded', ref],
        ],
      }
    }
    case 'action': {
      const ok = ev.status === 'executed'
      const rejected = ev.status === 'rejected'
      const refused = !ok && !rejected
      const steps: Step[] = [
        ['queue', refused ? 'blocked' : 'pass', ok ? 'approved by a named analyst' : rejected ? 'analyst rejected it' : `refused: ${ev.stage}`],
        ['gateway', refused ? 'blocked' : 'pass', refused ? `refused: ${ev.stage}` : 'all checks passed'],
      ]
      if (ok) steps.push(['mock_systems', 'pass', 'action executed (simulated)'])
      steps.push(['audit', 'pass', 'decision recorded'])
      return { gap: 260, steps }
    }
    case 'settings':
      return {
        gap: 0,
        steps: [['model', ev.provider === 'off' ? 'skipped' : 'pass', ev.provider === 'off' ? 'switched OFF by the CISO' : `switched on (${ev.provider})`]],
      }
    default:
      return null
  }
}

// ---------------------------------------------------------------- the drawing

interface Node {
  id: string
  x: number
  y: number
  w: number
  h: number
  name: string
  sub?: string
  ai?: boolean
}

const NODES: Node[] = [
  { id: 'email_src', x: 10, y: 8, w: 120, h: 40, name: 'Email' },
  { id: 'helpdesk_src', x: 150, y: 8, w: 120, h: 40, name: 'Help-desk call' },
  { id: 'teams_src', x: 290, y: 8, w: 120, h: 40, name: 'Teams' },
  { id: 'adapter', x: 10, y: 76, w: 400, h: 44, name: 'Normalise and mask', sub: 'one format · codes and passwords hidden' },
  { id: 'rules', x: 10, y: 156, w: 180, h: 44, name: 'Rules engine', sub: '17 rules · instant' },
  { id: 'model', x: 232, y: 168, w: 166, h: 42, name: 'Language model', sub: 'via model gateway', ai: true },
  { id: 'schema', x: 232, y: 224, w: 166, h: 32, name: 'Format check', ai: true },
  { id: 'grounding', x: 232, y: 270, w: 166, h: 32, name: 'Evidence check', ai: true },
  { id: 'policy', x: 220, y: 346, w: 190, h: 44, name: 'AI may only raise risk', sub: 'rules set the floor' },
  { id: 'helpdesk_check', x: 10, y: 412, w: 180, h: 44, name: 'Live help-desk check', sub: 'rules + active attacks' },
  { id: 'linker', x: 220, y: 412, w: 190, h: 44, name: 'Campaign linker', sub: 'AI links only suggested' },
  { id: 'helpdesk_console', x: 10, y: 484, w: 180, h: 44, name: 'Help-desk warning', sub: 'verify by callback' },
  { id: 'queue', x: 220, y: 484, w: 190, h: 44, name: 'Analyst decides', sub: 'each action + a reason' },
  { id: 'audit', x: 10, y: 564, w: 180, h: 44, name: 'Audit log', sub: 'tamper-evident' },
  { id: 'gateway', x: 220, y: 564, w: 190, h: 44, name: 'Action gateway', sub: 'allow-list · policy · role' },
  { id: 'mock_systems', x: 220, y: 628, w: 190, h: 36, name: 'Enterprise systems' },
]

/** Arrows: `to` lights up with its target stage, so the path a report takes is drawn as it moves. */
const EDGES: { to: string; d: string; dashed?: boolean }[] = [
  { to: 'adapter', d: 'M70 48V76' },
  { to: 'adapter', d: 'M210 48V76' },
  { to: 'adapter', d: 'M350 48V76' },
  { to: 'rules', d: 'M100 120V156' },
  { to: 'model', d: 'M380 120V168' },
  { to: 'schema', d: 'M315 210V224' },
  { to: 'grounding', d: 'M315 256V270' },
  { to: 'policy', d: 'M315 302V346' },
  { to: 'policy', d: 'M190 178H205V368H220' },
  { to: 'helpdesk_check', d: 'M100 200V412' },
  { to: 'helpdesk_check', d: 'M220 434H190', dashed: true },
  { to: 'linker', d: 'M315 390V412' },
  { to: 'helpdesk_console', d: 'M100 456V484' },
  { to: 'queue', d: 'M315 456V484' },
  { to: 'gateway', d: 'M250 528V564' },
  { to: 'mock_systems', d: 'M315 608V628' },
  { to: 'audit', d: 'M220 586H190' },
  { to: 'audit', d: 'M100 528V564' },
]

const AI_BLUE = 'oklch(0.6 0.14 240)'
const STROKE: Record<Status, string> = {
  pass: 'var(--risk-low)',
  raised: 'var(--risk-medium)',
  blocked: 'var(--risk-critical)',
  trimmed: 'var(--risk-medium)',
  alert: 'var(--risk-critical)',
  fallback: 'var(--muted-foreground)',
  skipped: 'var(--muted-foreground)',
  running: AI_BLUE,
}
const WORD: Record<Status, string> = {
  pass: 'ok',
  raised: 'raised',
  blocked: 'BLOCKED',
  trimmed: 'trimmed',
  alert: 'ALERT',
  fallback: 'fallback',
  skipped: 'off',
  running: 'working',
}

export function PipelineFlow({ feed, modelLabel, namesMasked }: { feed: LiveEvent[]; modelLabel?: string; namesMasked?: boolean }) {
  const [states, setStates] = useState<Record<string, StageState>>({})
  const [last, setLast] = useState<{ stage: string; s: StageState } | null>(null)
  const [big, setBig] = useState(false)
  const [now, setNow] = useState(0)
  const seen = useRef<Set<LiveEvent>>(new Set())
  const queue = useRef<Promise<void>>(Promise.resolve())
  const backlog = useRef(0)

  useEffect(() => {
    if (feed.length === 0) {
      // the event stream clears its feed on a demo reset
      queue.current = queue.current.then(() => {
        setStates({})
        setLast(null)
      })
      return
    }
    // feed is newest-first; play unseen events oldest-first, one step at a time
    const fresh = feed.filter((e) => !seen.current.has(e)).reverse()
    for (const ev of fresh) {
      seen.current.add(ev)
      const p = stepsFor(ev)
      if (!p) continue
      backlog.current += 1
      queue.current = queue.current.then(async () => {
        const { steps, gap } = await p
        for (const [stage, status, detail, ref] of steps) {
          const s = { status, detail, ref, at: Date.now() }
          setStates((prev) => ({ ...prev, [stage]: s }))
          setLast({ stage, s })
          // step by step, but catch up at once if events pile up (fast replay)
          if (gap && backlog.current <= 2) await sleep(gap)
        }
        backlog.current -= 1
      })
    }
  }, [feed])

  // boxes fade a few seconds after a report passes, so the path of the CURRENT report stands out
  // (a live call lights only the fast rules path; the AI zone stays dark)
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(t)
  }, [])
  const fresh = (st?: StageState) => {
    if (!st) return false
    if (big) return true // the expanded view holds everything that happened, for the walkthrough
    const age = now - st.at
    return age < (st.status === 'alert' || st.status === 'blocked' ? 25_000 : 7_000)
  }

  useEffect(() => {
    if (!big) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setBig(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [big])

  const nameOf = (id: string) => NODES.find((n) => n.id === id)?.name ?? id

  return (
    <div
      className={cn(
        'flex flex-col gap-2',
        big && 'fixed inset-0 z-50 overflow-auto bg-background p-8',
      )}
    >
      <div className="flex items-center gap-2">
        {big && <h2 className="text-2xl font-semibold tracking-tight">Triage360 architecture, live</h2>}
        <Button size="sm" variant="ghost" className="ml-auto h-7 gap-1 text-xs" onClick={() => setBig((b) => !b)}>
          {big ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
          {big ? 'Close (Esc)' : 'Expand'}
        </Button>
      </div>

      <svg
        viewBox="0 0 420 672"
        className={cn('w-full', big && 'mx-auto h-[80vh] w-auto')}
        role="img"
        aria-label="Triage360 architecture: a fast rules path and a fenced AI zone"
      >
        <defs>
          <marker id="flow-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M0 0L10 5L0 10z" fill="var(--muted-foreground)" />
          </marker>
        </defs>

        {/* trust boundaries */}
        <g stroke="var(--risk-critical)" strokeWidth="1.2" strokeDasharray="5 4" opacity="0.8">
          <line x1="4" x2="416" y1="62" y2="62" />
          <line x1="200" x2="416" y1="546" y2="546" />
        </g>
        <text x="80" y="59" fontSize="10" fill="var(--risk-critical)">
          TB1 · untrusted input
        </text>
        <text x="416" y="542" textAnchor="end" fontSize="10" fill="var(--risk-critical)">
          TB3 · named person required
        </text>

        {/* the fenced AI zone */}
        <rect x="220" y="136" width="190" height="180" rx="8" fill={AI_BLUE} fillOpacity="0.07" stroke={AI_BLUE} strokeWidth="1.5" strokeDasharray="6 4" />
        <text x="230" y="154" fontSize="11" fontWeight="700" fill={AI_BLUE}>
          AI zone (TB2)
        </text>
        <text x="106" y="306" fontSize="10" fill="var(--muted-foreground)">
          live path · no AI
        </text>

        {/* arrows; each one runs when its target lights up */}
        <g fill="none" strokeWidth="1.3">
          {EDGES.map((e, i) => {
            const st = states[e.to]
            const lit = fresh(st)
            return (
              <path
                key={`${i}-${st?.at ?? 0}`}
                d={e.d}
                stroke={lit && st ? STROKE[st.status] : 'var(--border)'}
                strokeWidth={lit ? 2 : 1.3}
                strokeDasharray={e.dashed ? '4 4' : undefined}
                markerEnd="url(#flow-arrow)"
                className={lit ? 't360-edge-run' : undefined}
              />
            )
          })}
        </g>

        {/* boxes */}
        {NODES.map((n) => {
          // ingestion shows whichever of its two steps (normalise, mask) ran last
          const latest = n.id === 'adapter' ? [states.adapter, states.redact].filter(Boolean).sort((a, b) => b!.at - a!.at)[0] : states[n.id]
          const st = fresh(latest) ? latest : undefined
          const color = st ? STROKE[st.status] : 'var(--border)'
          const cx = n.x + n.w / 2
          const word = st ? WORD[st.status] : null
          return (
            <g key={n.id + (st?.at ?? '')} className={st ? 't360-node-pop' : undefined} style={{ transformBox: 'fill-box', transformOrigin: 'center' }}>
              <rect
                x={n.x}
                y={n.y}
                width={n.w}
                height={n.h}
                rx="7"
                fill={st ? color : 'var(--card)'}
                fillOpacity={st ? (st.status === 'alert' || st.status === 'blocked' ? 0.18 : 0.1) : 1}
                stroke={color}
                strokeWidth={st ? 2 : 1.2}
              >
                <title>{st ? `${n.name}: ${st.detail}${st.ref ? ` (${st.ref})` : ''}` : n.name}</title>
              </rect>
              <text x={cx} y={n.y + (n.sub ? 19 : n.h / 2 + 4.5)} textAnchor="middle" fontSize="12.5" fontWeight="600" fill="var(--foreground)">
                {n.name}
              </text>
              {n.sub && (
                <text x={cx} y={n.y + 35} textAnchor="middle" fontSize="10.5" fill="var(--muted-foreground)">
                  {/* the AI model never sees names when the name-masking model is on */}
                  {n.id === 'model' && modelLabel
                    ? (namesMasked && !modelLabel.includes('(') ? `${modelLabel} · sees no names` : modelLabel).slice(0, 28)
                    : n.sub}
                </text>
              )}
              {word && (
                <g>
                  <rect x={n.x + n.w - 8 - word.length * 6.2} y={n.y - 7} width={word.length * 6.2 + 8} height="14" rx="7" fill={color} />
                  <text x={n.x + n.w - 4 - (word.length * 6.2) / 2 - 0} y={n.y + 3.5} textAnchor="middle" fontSize="9.5" fontWeight="700" fill="var(--background)">
                    {word}
                  </text>
                </g>
              )}
            </g>
          )
        })}
      </svg>

      <p className={cn('min-h-[2.5em] text-xs text-muted-foreground', big && 'mx-auto max-w-3xl text-center text-sm')} aria-live="polite">
        {last ? (
          <>
            <span className="font-mono text-foreground">{last.s.ref ?? ''}</span> {last.s.ref ? '· ' : ''}
            <span className="font-medium text-foreground">{nameOf(last.stage === 'redact' ? 'adapter' : last.stage)}</span>: {last.s.detail}
          </>
        ) : (
          'Waiting for the first report.'
        )}
      </p>
      <p className={cn('flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground', big && 'justify-center text-xs')}>
        <Legend color={STROKE.pass} label="passed" />
        <Legend color={STROKE.raised} label="raised risk" />
        <Legend color={STROKE.alert} label="alert / blocked" />
        <Legend color={STROKE.running} label="working" />
        <span>blue dashed box = AI zone: its output is untrusted until checked</span>
        <span>red dashed lines = trust boundaries</span>
      </p>
    </div>
  )
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <span className="flex items-center gap-1">
      <span className="inline-block size-2.5 rounded-sm" style={{ background: color }} />
      {label}
    </span>
  )
}
