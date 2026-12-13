import { useQuery } from '@tanstack/react-query'
import { BellRing, PhoneIncoming, Siren } from 'lucide-react'
import { Link } from 'react-router'

import { PageHeader, RiskBadge, StatusBadge, fmtTime, personName } from '@/components/bits'
import { LiveCallPanel } from '@/components/live-call'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { api } from '@/lib/api'

export default function HelpdeskPage() {
  const alerts = useQuery({ queryKey: ['alerts'], queryFn: api.alerts })
  const broadcasts = useQuery({ queryKey: ['broadcasts'], queryFn: api.broadcasts })
  const reports = useQuery({ queryKey: ['reports'], queryFn: api.reports })
  const tickets = (reports.data ?? []).filter((r) => r.channel === 'helpdesk')
  const alertFor = new Map((alerts.data ?? []).map((a) => [a.report_id, a]))

  return (
    <>
      <PageHeader
        title="Help-desk console"
        description="What a help-desk agent sees. Each new ticket is checked against active campaigns the moment it is logged."
      />
      <Card>
        <CardContent className="h-[min(560px,70vh)]">
          <LiveCallPanel />
        </CardContent>
      </Card>
      {(broadcasts.data ?? []).map((b) => (
        <Alert key={b.action_id} className="border-primary/40 bg-primary/5">
          <BellRing />
          <AlertTitle>SOC warning to the help desk</AlertTitle>
          <AlertDescription>
            {b.message}
            <span className="mt-1 block text-xs">
              Approved by {personName(b.by)} at {fmtTime(b.at)}
            </span>
          </AlertDescription>
        </Alert>
      ))}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <Card className="h-fit">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Siren className="size-4 text-risk-critical" /> Live alerts
            </CardTitle>
            <CardDescription>Uses rules and indicators only, so it is instant: no waiting for the model.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {(alerts.data ?? []).length === 0 && (
              <Empty className="py-8">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <PhoneIncoming />
                  </EmptyMedia>
                  <EmptyTitle>No alerts</EmptyTitle>
                  <EmptyDescription>Calls that match an active campaign will appear here.</EmptyDescription>
                </EmptyHeader>
              </Empty>
            )}
            {(alerts.data ?? []).map((a) => (
              <div
                key={a.id}
                role="alert"
                className="grid gap-2 rounded-lg border border-risk-critical/40 bg-risk-critical/8 p-3"
              >
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs">{fmtTime(a.ts)}</span>
                  <Link to={`/reports/${a.report_id}`} className="font-medium hover:underline">
                    Ticket {a.report_id}
                  </Link>
                  <RiskBadge risk={a.severity} className="ml-auto" />
                </div>
                <p className="text-sm font-medium">{a.guidance}</p>
                <p className="text-xs text-muted-foreground">
                  Matched on {a.matched_on} ·{' '}
                  <Link to={`/campaigns/${a.campaign_id}`} className="underline underline-offset-4">
                    {a.campaign_name}
                  </Link>
                </p>
              </div>
            ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Tickets</CardTitle>
            <CardDescription>Help-desk tickets, newest first.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {tickets.length === 0 && <p className="text-sm text-muted-foreground">No tickets yet.</p>}
            {tickets.map((t) => (
              <Link
                key={t.id}
                to={`/reports/${t.id}`}
                className="grid gap-1 rounded-lg border p-3 transition-colors hover:bg-muted/40"
              >
                <span className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-mono text-xs text-muted-foreground">{fmtTime(t.received_at)}</span>
                  <span className="font-medium">{t.subject}</span>
                  {alertFor.has(t.id) && (
                    <Badge variant="destructive" className="font-normal">
                      matches campaign
                    </Badge>
                  )}
                  <span className="ml-auto flex gap-2">
                    <RiskBadge risk={t.risk} />
                    <StatusBadge status={t.status} />
                  </span>
                </span>
                {t.summary && <span className="text-sm text-muted-foreground">{t.summary}</span>}
              </Link>
            ))}
          </CardContent>
        </Card>
      </div>
    </>
  )
}
