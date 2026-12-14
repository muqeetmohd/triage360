import { Headset, Mail, MessageSquare } from 'lucide-react'
import type { ReactNode } from 'react'

import { RiskBadge } from '@/components/bits'
import type { Campaign, Channel, HelpdeskAlert, LiveCall, ReportRow, RiskLabel } from '@/lib/api'
import { cn } from '@/lib/utils'

/**
 * One lane per channel, time left to right. Each dot is a report; lines are campaign links
 * (solid = shared indicator, dashed = similar story suggested by the model). The point of the
 * picture: one attack showing up on several channels, joined while it is still happening.
 */

const W = 820
const H = 330
const X0 = 118
const X1 = W - 24
const LANES: { channel: Channel; label: string; icon: ReactNode; y: number }[] = [
  { channel: 'email', label: 'Email', icon: <Mail className="size-4" />, y: 62 },
  { channel: 'helpdesk', label: 'Help desk', icon: <Headset className="size-4" />, y: 160 },
  { channel: 'teams', label: 'Teams', icon: <MessageSquare className="size-4" />, y: 258 },
]
const laneY = Object.fromEntries(LANES.map((l) => [l.channel, l.y])) as Record<Channel, number>

const RISK_FILL: Record<RiskLabel, string> = {
  low: 'var(--muted-foreground)',
  medium: 'var(--risk-medium)',
  high: 'var(--risk-high)',
  critical: 'var(--risk-critical)',
}

/** "sender:ap-portal@x.com, domain:x.com" -> "same sender (ap-portal@x.com)" */
const plainBasis = (basis: string) => {
  const parts = Object.fromEntries(basis.split(', ').map((p) => [p.split(':')[0], p.slice(p.indexOf(':') + 1)]))
  if (parts.sender) return `same sender (${parts.sender})`
  if (parts.domain) return `same fake website (${parts.domain})`
  if (parts.phone) return `same phone number (${parts.phone})`
  if (parts.account) return `same outside Teams account (${parts.account})`
  return basis
}

const hhmm = (d: Date) =>
  d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/New_York' })

interface Dot {
  id: string
  name: string
  x: number
  y: number
  risk: RiskLabel
  campaign: string | null
  live?: boolean
}

export function AttackMap({
  reports,
  campaigns,
  call,
  alerts = [],
  stage = false,
  onSelect,
}: {
  reports: ReportRow[]
  campaigns: Campaign[]
  call: LiveCall | null
  alerts?: HelpdeskAlert[]
  stage?: boolean
  onSelect?: (reportId: string) => void
}) {
  const liveCall = call && !call.ended_at && !reports.some((r) => r.id === call.id) ? call : null
  const times = [...reports.map((r) => +new Date(r.received_at)), ...(liveCall ? [+new Date(liveCall.sim_time)] : [])]
  const t0 = times.length ? Math.min(...times) : 0
  const t1raw = times.length ? Math.max(...times) : t0 + 3600_000
  const t1 = Math.max(t1raw, t0 + 30 * 60_000)
  // more room on the right: the newest dots (and the live call) sit there, with their name labels
  const padL = (t1 - t0) * 0.04
  const padR = (t1 - t0) * 0.1
  const x = (t: number) => X0 + ((t - (t0 - padL)) / (t1 + padR - (t0 - padL))) * (X1 - X0)

  // place dots; nudge dots that would overlap in the same lane
  const dots: Dot[] = []
  const lastX: Partial<Record<Channel, { x: number; flip: number }>> = {}
  for (const r of [...reports].sort((a, b) => +new Date(a.received_at) - +new Date(b.received_at))) {
    const ch = r.channel as Channel
    let y = laneY[ch]
    const px = x(+new Date(r.received_at))
    const prev = lastX[ch]
    let flip = 0
    if (prev && px - prev.x < 48) {
      flip = prev.flip === 1 ? -1 : 1
      y += flip * 22
    }
    lastX[ch] = { x: px, flip }
    dots.push({ id: r.id, name: r.person?.split(' ')[0] ?? r.id, x: px, y, risk: r.risk as RiskLabel, campaign: r.campaign_id ?? null })
  }
  if (liveCall) {
    dots.push({
      id: 'LIVE',
      name: 'LIVE CALL',
      x: x(+new Date(liveCall.sim_time)),
      y: laneY.helpdesk,
      risk: liveCall.alert ? 'critical' : (liveCall.risk as RiskLabel),
      campaign: liveCall.alert?.campaign_id ?? null,
      live: true,
    })
  }
  const pos = new Map(dots.map((d) => [d.id, d]))
  const nameOf = new Map(reports.map((r) => [r.id, `${r.person?.split(' ')[0] ?? r.id} (${r.channel === 'helpdesk' ? 'call' : r.channel})`]))
  const campRisk = new Map(campaigns.map((c) => [c.id, c.risk as RiskLabel]))

  const ticks: number[] = []
  const step = t1 - t0 > 3 * 3600_000 ? 3600_000 : t1 - t0 > 90 * 60_000 ? 30 * 60_000 : 15 * 60_000
  if (times.length) for (let t = Math.ceil((t0 - padL) / step) * step; t <= t1 + padR; t += step) ticks.push(t)

  // help-desk warnings: a dashed line from the call to the attack it matched (live or finished)
  const matches = alerts
    .map((a) => {
      const from = liveCall && a.report_id === liveCall.id ? 'LIVE' : a.report_id
      const members = campaigns.find((c) => c.id === a.campaign_id)?.report_ids ?? []
      const to = members.filter((m) => pos.has(m) && m !== a.report_id).at(-1)
      return pos.has(from) && to ? { from, to, why: a.matched_on, key: a.id } : null
    })
    .filter((m): m is { from: string; to: string; why: string; key: string } => m !== null)

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Reports by channel over time, linked into campaigns">
        {LANES.map((l) => (
          <g key={l.channel}>
            <line x1={X0 - 8} x2={X1} y1={l.y} y2={l.y} stroke="var(--border)" strokeWidth={1} />
            <foreignObject x={0} y={l.y - 14} width={X0 - 14} height={28}>
              <div className={cn('flex items-center gap-2 font-medium text-muted-foreground', stage ? 'text-[15px]' : 'text-sm')}>
                {l.icon} {l.label}
              </div>
            </foreignObject>
          </g>
        ))}
        {ticks.map((t) => (
          <text key={t} x={x(t)} y={H - 6} textAnchor="middle" fontSize={11} fill="var(--muted-foreground)">
            {hhmm(new Date(t))}
          </text>
        ))}

        {/* campaign links */}
        {campaigns.flatMap((c) =>
          c.links
            .filter((lk) => lk.status !== 'rejected' && pos.has(lk.a) && pos.has(lk.b))
            .map((lk) => {
              const a = pos.get(lk.a)!
              const b = pos.get(lk.b)!
              const cross = Math.abs(a.y - b.y) > 40
              const mx = (a.x + b.x) / 2
              const my = cross ? (a.y + b.y) / 2 : Math.min(a.y, b.y) - 26
              const story = lk.kind === 'story'
              return (
                <path
                  key={`${c.id}:${lk.a}:${lk.b}`}
                  d={`M ${a.x} ${a.y} Q ${mx + (cross ? 30 : 0)} ${my} ${b.x} ${b.y}`}
                  fill="none"
                  stroke={RISK_FILL[(c.risk as RiskLabel) ?? 'high']}
                  strokeWidth={cross ? 3 : 2.2}
                  strokeDasharray={story && lk.status === 'suggested' ? '6 5' : undefined}
                  opacity={0.85}
                  className="animate-in fade-in duration-700"
                >
                  <title>{`${lk.a} ↔ ${lk.b}: ${lk.basis}${story ? ` (${lk.status})` : ''}`}</title>
                </path>
              )
            }),
        )}
        {matches.map((m) => (
          <path
            key={m.key}
            d={`M ${pos.get(m.from)!.x} ${pos.get(m.from)!.y} L ${pos.get(m.to)!.x} ${pos.get(m.to)!.y}`}
            stroke="var(--risk-critical)"
            strokeWidth={3}
            strokeDasharray="4 4"
            className="animate-in fade-in duration-500"
          >
            <title>{`Help-desk warning: ${m.why}`}</title>
          </path>
        ))}

        {/* reports */}
        {dots.map((d) => {
          const ring = d.campaign ? campRisk.get(d.campaign) : undefined
          return (
            <g
              key={d.id}
              className={cn('animate-in zoom-in-50 fade-in duration-500', !d.live && onSelect && 'cursor-pointer')}
              style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
              onClick={() => !d.live && !d.id.startsWith('H-LIVE') && onSelect?.(d.id)}
            >
              <title>{d.live ? 'Live call' : `${d.name}: click to see the message`}</title>
              {d.live && (
                <circle cx={d.x} cy={d.y} r={20} fill="none" stroke={RISK_FILL[d.risk]} strokeWidth={2} className="animate-ping" style={{ transformBox: 'fill-box', transformOrigin: 'center' }} />
              )}
              {ring && <circle cx={d.x} cy={d.y} r={15} fill="none" stroke={RISK_FILL[ring]} strokeWidth={2.5} />}
              <circle cx={d.x} cy={d.y} r={d.live ? 13 : 10} fill={RISK_FILL[d.risk]} opacity={d.risk === 'low' ? 0.45 : 1} />
              <text x={d.x} y={d.y + (d.y >= laneY.teams ? -20 : 29)} textAnchor="middle" fontSize={d.live ? 13 : 12.5} fontWeight={d.live ? 700 : 600} fill="var(--foreground)">
                {d.name}
              </text>
            </g>
          )
        })}
      </svg>

      <div className="flex flex-col gap-2 overflow-y-auto">
        {campaigns.length === 0 && (
          <p className="text-sm text-muted-foreground">No attack found yet. Messages and calls that share an indicator or a story will join up here.</p>
        )}
        {campaigns.map((c) => (
          <div
            key={c.id}
            className={cn(
              'animate-in fade-in flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-3 py-2 duration-500',
              c.risk === 'critical' && 'border-risk-critical/50 bg-risk-critical/8',
            )}
          >
            <span className={cn('font-semibold', stage && 'text-base')}>{c.name}</span>
            <RiskBadge risk={c.risk as RiskLabel} />
            <span className="text-sm text-muted-foreground">
              {c.report_ids.length} messages and calls · {c.channels.length} channel{c.channels.length > 1 ? 's' : ''}
            </span>
            <span className="w-full text-sm text-muted-foreground">
              {c.risk_reason.replace('highest member risk is', 'highest risk:').replace(/\(([^)]*)\)/, (_, ch: string) => `(${ch.replace('helpdesk', 'calls')})`)}
            </span>
            <ul className="w-full text-sm">
              {c.links
                .filter((lk) => lk.status !== 'rejected')
                .slice(0, 5)
                .map((lk) => (
                  <li key={`${lk.a}:${lk.b}`} className="flex gap-1.5 truncate">
                    <span className="font-medium">
                      {nameOf.get(lk.a) ?? lk.a} ↔ {nameOf.get(lk.b) ?? lk.b}
                    </span>
                    <span className={cn('truncate', lk.kind === 'story' ? 'text-sky-700 dark:text-sky-400' : 'text-muted-foreground')}>
                      {lk.kind === 'story'
                        ? `same story, spotted by our AI model${lk.status === 'suggested' ? ' (an analyst confirms)' : ' (confirmed)'}: ${lk.basis.replace(/^similar story: /, '')}`
                        : plainBasis(lk.basis)}
                    </span>
                  </li>
                ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  )
}
