/* eslint-disable react-refresh/only-export-components */
import { Headset, Mail, MessageSquare } from 'lucide-react'
import type { ReactNode } from 'react'

import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { Channel, Fraction, RiskLabel } from '@/lib/api'
import { cn } from '@/lib/utils'

const RISK_STYLE: Record<RiskLabel, string> = {
  low: 'bg-risk-low/12 text-risk-low border-risk-low/30',
  medium: 'bg-risk-medium/15 text-risk-medium border-risk-medium/35',
  high: 'bg-risk-high/15 text-risk-high border-risk-high/35',
  critical: 'bg-risk-critical/15 text-risk-critical border-risk-critical/40',
}
const RISK_DOT: Record<RiskLabel, string> = {
  low: 'bg-risk-low',
  medium: 'bg-risk-medium',
  high: 'bg-risk-high',
  critical: 'bg-risk-critical',
}

export function RiskBadge({ risk, className }: { risk: RiskLabel; className?: string }) {
  return (
    <Badge variant="outline" className={cn('gap-1.5 capitalize', RISK_STYLE[risk], className)}>
      <span className={cn('size-1.5 rounded-full', RISK_DOT[risk])} aria-hidden />
      {risk}
    </Badge>
  )
}

export function RiskDot({ risk }: { risk: RiskLabel }) {
  return <span className={cn('inline-block size-2 rounded-full', RISK_DOT[risk])} aria-label={`${risk} risk`} />
}

const CHANNEL: Record<Channel, { icon: typeof Mail; label: string }> = {
  email: { icon: Mail, label: 'Email' },
  helpdesk: { icon: Headset, label: 'Help desk' },
  teams: { icon: MessageSquare, label: 'Teams' },
}

export function ChannelIcon({ channel, className }: { channel: Channel; className?: string }) {
  const { icon: Icon, label } = CHANNEL[channel]
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className={cn('inline-flex text-muted-foreground', className)}>
          <Icon className="size-4" aria-label={label} />
        </span>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

export function ChannelBadge({ channel }: { channel: Channel }) {
  const { icon: Icon, label } = CHANNEL[channel]
  return (
    <Badge variant="secondary" className="gap-1 font-normal">
      <Icon className="size-3" aria-hidden />
      {label}
    </Badge>
  )
}

export const channelLabel = (c: Channel) => CHANNEL[c].label

const STATUS_LABEL: Record<string, string> = {
  pending_model: 'Model reading',
  auto_triaged: 'Triaged',
  manual_queue: 'Manual queue',
  analyst_reviewed: 'Analyst reviewed',
}

export function StatusBadge({ status }: { status: string }) {
  return (
    <Badge
      variant={status === 'manual_queue' ? 'destructive' : status === 'analyst_reviewed' ? 'default' : 'secondary'}
      className={cn('font-normal', status === 'pending_model' && 'animate-pulse')}
    >
      {STATUS_LABEL[status] ?? status}
    </Badge>
  )
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string
  description?: ReactNode
  actions?: ReactNode
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

/** A metric shown as "num of den" with the percentage, as the handbook asks. */
export function FractionStat({
  title,
  value,
  hint,
  good = true,
}: {
  title: string
  value: Fraction | undefined
  hint?: string
  good?: boolean
}) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardDescription>{title}</CardDescription>
        <CardTitle className="text-2xl tabular-nums">
          {value ? (
            <>
              {value.num}
              <span className="text-base font-normal text-muted-foreground"> of {value.den}</span>
            </>
          ) : (
            '—'
          )}
        </CardTitle>
      </CardHeader>
      <CardContent className="text-xs text-muted-foreground">
        {value?.pct != null && (
          <span className={cn('font-medium', good ? 'text-foreground' : 'text-risk-critical')}>{value.pct}%</span>
        )}
        {hint && <span> · {hint}</span>}
      </CardContent>
    </Card>
  )
}

export function Stat({ title, value, hint }: { title: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardDescription>{title}</CardDescription>
        <CardTitle className="text-2xl tabular-nums">{value}</CardTitle>
      </CardHeader>
      {hint && <CardContent className="text-xs text-muted-foreground">{hint}</CardContent>}
    </Card>
  )
}

export const fmtTime = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

export const fmtDateTime = (iso: string) =>
  new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })

export const personName = (id: string | null | undefined) =>
  id
    ? id
        .split('.')
        .map((p) => p[0].toUpperCase() + p.slice(1))
        .join(' ')
    : '—'
