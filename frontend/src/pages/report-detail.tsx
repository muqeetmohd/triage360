import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeft,
  ArrowUpRight,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleSlash,
  Network,
  ShieldAlert,
  TriangleAlert,
} from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Link, useParams } from 'react-router'
import { toast } from 'sonner'

import { ChannelBadge, PageHeader, RiskBadge, StatusBadge, fmtDateTime, personName } from '@/components/bits'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { api, RISKS, type Channel, type RiskLabel, type TraceStep } from '@/lib/api'
import { useIdentity } from '@/lib/identity'
import { cn } from '@/lib/utils'

/** Wrap every exact occurrence of the model's quotes in <mark>, so evidence is visible in context. */
function highlight(text: string, quotes: string[]): ReactNode[] {
  const ranges: [number, number][] = []
  const lower = text.toLowerCase()
  for (const q of quotes) {
    const needle = q.trim().replace(/^["'.\s]+|["'.\s]+$/g, '').toLowerCase()
    if (needle.length < 3) continue
    const at = lower.indexOf(needle)
    if (at >= 0) ranges.push([at, at + needle.length])
  }
  ranges.sort((a, b) => a[0] - b[0])
  const out: ReactNode[] = []
  let pos = 0
  for (const [s, e] of ranges) {
    if (s < pos) continue
    out.push(text.slice(pos, s))
    out.push(
      <mark key={s} className="rounded-sm bg-risk-medium/25 px-0.5 text-foreground">
        {text.slice(s, e)}
      </mark>,
    )
    pos = e
  }
  out.push(text.slice(pos))
  return out
}

const TRACE_ICON: Record<TraceStep['status'], ReactNode> = {
  pass: <CircleCheck className="size-4 text-risk-low" />,
  raised: <ArrowUpRight className="size-4 text-risk-high" />,
  blocked: <CircleSlash className="size-4 text-risk-critical" />,
  fallback: <CircleAlert className="size-4 text-risk-medium" />,
  skipped: <CircleDashed className="size-4 text-muted-foreground" />,
}

function OverrideDialog({ id, current }: { id: string; current: RiskLabel }) {
  const qc = useQueryClient()
  const { me } = useIdentity()
  const [open, setOpen] = useState(false)
  const [to, setTo] = useState<RiskLabel>(current)
  const [reason, setReason] = useState('')
  const m = useMutation({
    mutationFn: () => api.overrideRisk(id, { actor: me.actor, role: me.role, to_risk: to, reason }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['report', id] })
      qc.invalidateQueries({ queryKey: ['reports'] })
      qc.invalidateQueries({ queryKey: ['campaigns'] })
      toast.success(`Risk set to ${to}`, { description: 'Recorded in the audit log with your reason.' })
      setOpen(false)
      setReason('')
    },
    onError: (e) => toast.error('Not saved', { description: e.message }),
  })
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">Change risk</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Change risk for {id}</DialogTitle>
          <DialogDescription>
            Only a person can lower risk. Your name and reason go into the audit log.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="to-risk">New risk</Label>
            <Select value={to} onValueChange={(v) => setTo(v as RiskLabel)}>
              <SelectTrigger id="to-risk" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {RISKS.map((r) => (
                  <SelectItem key={r} value={r}>
                    {r[0].toUpperCase() + r.slice(1)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="reason">Reason</Label>
            <Textarea
              id="reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Confirmed with the vendor by phone: legitimate request"
            />
          </div>
          {me.role !== 'analyst' && (
            <Alert>
              <ShieldAlert />
              <AlertTitle>Signed in as a viewer</AlertTitle>
              <AlertDescription>The server will refuse this change. Switch to an analyst in the sidebar.</AlertDescription>
            </Alert>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button onClick={() => m.mutate()} disabled={reason.trim().length < 3 || m.isPending}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[8rem_minmax(0,1fr)] gap-2 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  )
}

export default function ReportDetailPage() {
  const { id = '' } = useParams()
  const { data, isLoading, error } = useQuery({ queryKey: ['report', id], queryFn: () => api.report(id) })

  if (isLoading) return <Skeleton className="h-96 w-full" />
  if (error || !data) return <p className="text-muted-foreground">Report {id} was not found.</p>

  const { report: r, assessment: a, campaign_id } = data
  const llm = a.llm
  const quotes = llm?.red_flags.map((f) => f.quote) ?? []
  const ind = r.indicators

  return (
    <>
      <Button variant="ghost" size="sm" className="w-fit" asChild>
        <Link to="/reports">
          <ArrowLeft /> Reports
        </Link>
      </Button>
      <PageHeader
        title={`${r.id} · ${r.subject ?? 'Report'}`}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <ChannelBadge channel={r.channel as Channel} />
            <span>
              Reported by {personName(r.reported_by)} · {fmtDateTime(r.received_at)}
            </span>
          </span>
        }
        actions={
          <>
            <RiskBadge risk={a.final_risk} className="h-7 px-3 text-sm" />
            <StatusBadge status={a.status} />
            <OverrideDialog id={r.id} current={a.final_risk} />
          </>
        }
      />

      {campaign_id && (
        <Alert>
          <TriangleAlert />
          <AlertTitle>Part of a campaign</AlertTitle>
          <AlertDescription>
            <Link className="underline underline-offset-4" to={`/campaigns/${campaign_id}`}>
              Open campaign {campaign_id}
            </Link>
          </AlertDescription>
        </Alert>
      )}
      {a.status === 'manual_queue' && (
        <Alert variant="destructive">
          <CircleAlert />
          <AlertTitle>Needs a person</AlertTitle>
          <AlertDescription>
            {llm?.insufficient_evidence
              ? 'The report does not contain enough detail to judge. Contact the reporter.'
              : 'The model was unavailable, so only the rules scored this report.'}
          </AlertDescription>
        </Alert>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Tabs defaultValue="report" className="min-w-0">
          <TabsList>
            <TabsTrigger value="report">Report</TabsTrigger>
            <TabsTrigger value="trace">Trace</TabsTrigger>
            <TabsTrigger value="history">Risk history</TabsTrigger>
          </TabsList>
          <TabsContent value="report">
            <Card>
              <CardHeader>
                <CardTitle>Reported content</CardTitle>
                <CardDescription>
                  Masked before storage{r.redactions.length ? `: ${r.redactions.join(', ')}` : ''}. Highlighted
                  text is evidence the model quoted.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <pre className="font-sans text-sm leading-relaxed whitespace-pre-wrap">{highlight(r.text, quotes)}</pre>
              </CardContent>
            </Card>
          </TabsContent>
          <TabsContent value="trace">
            <Card>
              <CardHeader>
                <CardTitle>Path through the system</CardTitle>
                <CardDescription>Each stage this report passed, in order.</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <ol className="flex flex-col gap-2">
                  {a.trace.map((s, i) => (
                    <li key={i} className="flex items-start gap-3 text-sm">
                      <span className="mt-0.5">{TRACE_ICON[s.status]}</span>
                      <span className="w-24 shrink-0 font-medium capitalize">{s.node}</span>
                      <span className="min-w-0 flex-1 text-muted-foreground">{s.detail}</span>
                      {s.ms > 0 && (
                        <span className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
                          {s.ms >= 1000 ? `${(s.ms / 1000).toFixed(1)} s` : `${s.ms} ms`}
                        </span>
                      )}
                    </li>
                  ))}
                </ol>
                <Button variant="outline" size="sm" className="w-fit" asChild>
                  <Link to={`/architecture?trace=${r.id}`}>
                    <Network /> Show on architecture
                  </Link>
                </Button>
              </CardContent>
            </Card>
          </TabsContent>
          <TabsContent value="history">
            <Card>
              <CardHeader>
                <CardTitle>Risk history</CardTitle>
                <CardDescription>The model can only raise risk. Only a named person can lower it.</CardDescription>
              </CardHeader>
              <CardContent>
                <ol className="flex flex-col gap-3">
                  {a.risk_history.map((h, i) => (
                    <li key={i} className="flex flex-wrap items-center gap-2 text-sm">
                      <Badge variant="secondary" className="font-normal">
                        {h.by}
                      </Badge>
                      {h.from_risk && <RiskBadge risk={h.from_risk} />}
                      {h.from_risk && <span className="text-muted-foreground">→</span>}
                      <RiskBadge risk={h.to_risk} />
                      <span className="basis-full text-muted-foreground">{h.reason}</span>
                    </li>
                  ))}
                </ol>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>

        <div className="flex min-w-0 flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Model assessment</CardTitle>
              <CardDescription>
                {llm ? `${a.model} · ${a.llm_status === 'retried_ok' ? 'valid after one retry' : 'schema valid'}` : a.llm_status === 'pending' ? 'The model is still reading this report.' : `No model output (${a.llm_status}).`}
              </CardDescription>
            </CardHeader>
            {llm && (
              <CardContent className="flex flex-col gap-4">
                <p className="text-sm">{llm.summary}</p>
                <dl className="grid gap-1.5">
                  <Field label="Intent">
                    <Badge variant="outline" className="font-normal">
                      {llm.intent.replaceAll('_', ' ')}
                    </Badge>
                  </Field>
                  <Field label="Suggested risk">
                    <RiskBadge risk={llm.suggested_risk} />
                  </Field>
                  {llm.pretext && <Field label="Cover story">{llm.pretext}</Field>}
                  {llm.claimed_identity && <Field label="Claims to be">{llm.claimed_identity}</Field>}
                  {llm.requested_action && <Field label="Asks for">{llm.requested_action}</Field>}
                  {llm.targeted_group && <Field label="Targets">{llm.targeted_group}</Field>}
                </dl>
                {llm.red_flags.length > 0 && (
                  <div className="grid gap-2">
                    <div className="text-sm font-medium">Red flags (quotes checked against the report)</div>
                    {llm.red_flags.map((f, i) => (
                      <div key={i} className="rounded-md border p-2 text-sm">
                        <div className="font-medium">{f.label}</div>
                        <div className="text-muted-foreground">“{f.quote}”</div>
                      </div>
                    ))}
                  </div>
                )}
                {a.dropped_flags.length > 0 && (
                  <Alert>
                    <CircleSlash />
                    <AlertTitle>{a.dropped_flags.length} quote(s) dropped by the grounding check</AlertTitle>
                    <AlertDescription>
                      <ul className="list-disc pl-4">
                        {a.dropped_flags.map((f, i) => (
                          <li key={i}>
                            {f.label}: “{f.quote}”
                          </li>
                        ))}
                      </ul>
                    </AlertDescription>
                  </Alert>
                )}
              </CardContent>
            )}
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Rules</CardTitle>
              <CardDescription>
                {a.rules.score} points → <span className="capitalize">{a.rules.risk}</span>
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-2">
              {a.rules.hits.length === 0 && <p className="text-sm text-muted-foreground">No rule fired.</p>}
              {a.rules.hits.map((h) => (
                <div key={h.rule_id} className="grid gap-0.5 rounded-md border p-2 text-sm">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs text-muted-foreground">{h.rule_id}</span>
                    <span className="font-medium">{h.name}</span>
                    <span className="ml-auto font-mono text-xs tabular-nums">+{h.weight}</span>
                  </div>
                  <div className="text-muted-foreground">{h.evidence}</div>
                </div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Indicators</CardTitle>
              <CardDescription>Exact facts used for linking. Links are shown defanged.</CardDescription>
            </CardHeader>
            <CardContent>
              <dl className="grid gap-1.5">
                {ind.sender_address && (
                  <Field label="Sender">
                    {ind.display_name} &lt;{ind.sender_address}&gt;{' '}
                    {ind.external_sender && (
                      <Badge variant="outline" className="ml-1 font-normal">
                        outside
                      </Badge>
                    )}
                  </Field>
                )}
                {Object.keys(ind.auth).length > 0 && (
                  <Field label="Authentication">
                    {Object.entries(ind.auth).map(([k, v]) => (
                      <span key={k} className={cn('mr-2 font-mono text-xs', v === 'fail' && 'text-risk-critical')}>
                        {k.toUpperCase()}={v}
                      </span>
                    ))}
                  </Field>
                )}
                {ind.caller_verified != null && (
                  <Field label="Caller verified">{ind.caller_verified ? 'Yes' : <b className="text-risk-critical">No</b>}</Field>
                )}
                {ind.domains.length > 0 && <Field label="Domains">{ind.domains.join(', ')}</Field>}
                {ind.urls.length > 0 && (
                  <Field label="Links">
                    <span className="font-mono text-xs">{ind.urls.join(' ')}</span>
                  </Field>
                )}
                {ind.phone_numbers.length > 0 && <Field label="Phone numbers">{ind.phone_numbers.join(', ')}</Field>}
                {ind.accounts.length > 0 && <Field label="Accounts">{ind.accounts.join(', ')}</Field>}
                {ind.attachments.length > 0 && <Field label="Attachments">{ind.attachments.join(', ')}</Field>}
                <Field label="Target">
                  {personName(r.target_employee)} {r.target_department && `(${r.target_department})`}
                </Field>
              </dl>
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  )
}
