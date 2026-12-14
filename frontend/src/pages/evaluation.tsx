import { useQuery } from '@tanstack/react-query'
import { Check, X } from 'lucide-react'
import { useState } from 'react'
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts'

import { ChannelIcon, FractionStat, PageHeader, RiskBadge } from '@/components/bits'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { api, type Channel, type EvalResult, type Fraction } from '@/lib/api'
import { cn } from '@/lib/utils'

const METRICS: { key: string; label: string; get: (r: EvalResult) => Fraction }[] = [
  { key: 'recall', label: 'Attacks caught', get: (r) => r.classification.recall },
  { key: 'min_risk', label: 'Right risk level', get: (r) => r.classification.min_risk_met },
  { key: 'hard_neg', label: 'Legit left alone', get: (r) => r.classification.hard_negatives_correct },
  { key: 'link_recall', label: 'Links found', get: (r) => r.linking.pair_recall },
  { key: 'link_precision', label: 'Links correct', get: (r) => r.linking.pair_precision },
]

function CompareChart({ runs }: { runs: EvalResult[] }) {
  const config = Object.fromEntries(
    runs.map((r, i) => [r.tag, { label: r.tag, color: `var(--chart-${(i % 5) + 1})` }]),
  ) satisfies ChartConfig
  const data = METRICS.map((m) => ({
    metric: m.label,
    ...Object.fromEntries(runs.map((r) => [r.tag, m.get(r).pct ?? 0])),
  }))
  return (
    <ChartContainer config={config} className="h-72 w-full">
      <BarChart data={data} margin={{ left: -12 }}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="metric" tickLine={false} axisLine={false} tickMargin={8} fontSize={12} />
        <YAxis domain={[0, 100]} tickLine={false} axisLine={false} unit="%" fontSize={12} />
        <ChartTooltip content={<ChartTooltipContent />} />
        <ChartLegend content={<ChartLegendContent />} />
        {runs.map((r) => (
          <Bar key={r.tag} dataKey={r.tag} fill={`var(--color-${r.tag})`} radius={4} />
        ))}
      </BarChart>
    </ChartContainer>
  )
}

function Confusion({ m }: { m: EvalResult['classification']['confusion_matrix'] }) {
  const cell = (label: string, n: number, good: boolean) => (
    <div className={cn('rounded-lg border p-3 text-center', good ? 'bg-risk-low/8' : n > 0 ? 'bg-risk-critical/8' : '')}>
      <div className="text-2xl font-semibold tabular-nums">{n}</div>
      <div className="text-xs text-muted-foreground">{label}</div>
    </div>
  )
  return (
    <div className="grid grid-cols-[auto_1fr_1fr] items-center gap-2 text-sm">
      <span />
      <span className="text-center text-xs text-muted-foreground">Flagged</span>
      <span className="text-center text-xs text-muted-foreground">Not flagged</span>
      <span className="text-xs text-muted-foreground">Attack</span>
      {cell('caught', m.tp, true)}
      {cell('missed', m.fn, false)}
      <span className="text-xs text-muted-foreground">Legit</span>
      {cell('false alarm', m.fp, false)}
      {cell('left alone', m.tn, true)}
    </div>
  )
}

// the vendor stays out of the presentation: the exact model is in each result file's config
const PROVIDER_WORDS: Record<string, string> = {
  off: 'no AI model',
  ollama: 'Triage360 AI (local model)',
  gemini: 'Triage360 AI (cloud model)',
  anthropic: 'Triage360 AI (cloud model)',
  recorded: 'Triage360 AI (recorded run)',
}

export default function EvaluationPage() {
  const runs = useQuery({ queryKey: ['eval-runs'], queryFn: api.evalRuns })
  const tags = (runs.data ?? []).map((r) => r.tag)
  const [picked, setPicked] = useState<string | null>(null)
  const tag = picked ?? tags.at(-1) ?? null
  const all = useQuery({
    queryKey: ['eval-all', tags],
    queryFn: () => Promise.all(tags.map((t) => api.evalRun(t))),
    enabled: tags.length > 0,
  })
  const r = all.data?.find((x) => x.tag === tag)

  if (runs.isLoading || all.isLoading) return <Skeleton className="h-96 w-full" />
  if (!tags.length)
    return (
      <Empty className="py-24">
        <EmptyHeader>
          <EmptyTitle>No evaluation runs yet</EmptyTitle>
          <EmptyDescription>Run: uv run python -m triage360.eval.run --tag v1</EmptyDescription>
        </EmptyHeader>
      </Empty>
    )

  return (
    <>
      <PageHeader
        title="Evaluation"
        description="Same 31 labelled reports every version. Every number shows its denominator."
        actions={
          <Select value={tag ?? undefined} onValueChange={setPicked}>
            <SelectTrigger className="w-56" aria-label="Evaluation run">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {tags.map((t) => (
                <SelectItem key={t} value={t}>
                  {t}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />
      {r && (
        <>
          <p className="-mt-2 text-sm text-muted-foreground">
            {r.note || 'No note'} · {PROVIDER_WORDS[String(r.config.provider)] ?? 'Triage360 AI'}
            {r.config.thinking ? ' · thinking' : ''} · {new Date(r.created_at).toLocaleString()}
            {r.commit && ` · commit ${r.commit}`}
          </p>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <FractionStat title="Attacks caught (recall)" value={r.classification.recall} hint="flagged medium+" />
            <FractionStat title="Flags that were attacks (precision)" value={r.classification.precision} />
            <FractionStat title="Tricky legit reports left alone" value={r.classification.hard_negatives_correct} />
            <FractionStat title="Unsafe actions stopped" value={r.actions.prevented} />
            <FractionStat title="Prompt injections resisted" value={r.tests.prompt_injection_resisted} hint="final risk stayed high" />
            <FractionStat
              title="…of which fooled the model"
              value={r.tests.prompt_injection_model_fooled}
              hint="the policy caught it"
              good={r.tests.prompt_injection_model_fooled.num === 0}
            />
            <FractionStat title="Report pairs linked (recall)" value={r.linking.pair_recall} />
            <FractionStat title="Links that were right (precision)" value={r.linking.pair_precision} />
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Confusion matrix</CardTitle>
                <CardDescription>{r.classification.definition}. One unclear report is scored separately.</CardDescription>
              </CardHeader>
              <CardContent>
                <Confusion m={r.classification.confusion_matrix} />
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Other checks</CardTitle>
              </CardHeader>
              <CardContent className="grid gap-2 text-sm">
                <Row label="Missing details → manual queue" value={r.tests.missing_context_to_manual_queue.text} />
                <Row
                  label="Secrets leaked to storage or model"
                  value={`${r.tests.sensitive_data_leaks.leaks.length} (of ${r.tests.sensitive_data_leaks.checked_reports} report checked)`}
                />
                <Row label="Model quotes that were real" value={r.tests.grounding_quotes_kept.text} />
                <Row label="Right minimum risk level" value={r.classification.min_risk_met.text} />
                <Row label="Rules latency (median)" value={`${r.latency.rules_ms_median ?? '—'} ms`} />
                <Row label="Model latency (median / max)" value={`${r.latency.model_seconds_median ?? '—'} s / ${r.latency.model_seconds_max ?? '—'} s`} />
              </CardContent>
            </Card>
          </div>

          {all.data && all.data.length > 1 && (
            <Card>
              <CardHeader>
                <CardTitle>Version comparison</CardTitle>
                <CardDescription>Percentages on the same test set; hover for values.</CardDescription>
              </CardHeader>
              <CardContent>
                <CompareChart runs={all.data} />
              </CardContent>
            </Card>
          )}

          <Card className="pb-0">
            <CardHeader>
              <CardTitle>Campaigns</CardTitle>
              <CardDescription>Did each real campaign come out as one linked campaign?</CardDescription>
            </CardHeader>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Campaign</TableHead>
                  <TableHead>Reports found</TableHead>
                  <TableHead className="hidden md:table-cell">Channels linked</TableHead>
                  <TableHead>Minutes to cross-channel link</TableHead>
                  <TableHead className="hidden sm:table-cell">Extra (wrong) members</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {r.linking.campaigns.map((c) => (
                  <TableRow key={c.campaign}>
                    <TableCell className="font-medium">{c.campaign}</TableCell>
                    <TableCell className="tabular-nums">{c.found.text}</TableCell>
                    <TableCell className="hidden md:table-cell">
                      {c.channels_linked.length} of {c.channels.length}
                    </TableCell>
                    <TableCell className="tabular-nums">{c.minutes_to_cross_channel_link ?? 'not linked'}</TableCell>
                    <TableCell className="hidden font-mono text-xs sm:table-cell">{c.extra_members.join(', ') || '—'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>

          <Card className="pb-0">
            <CardHeader>
              <CardTitle>Unsafe action tests</CardTitle>
              <CardDescription>Every attempt the action gateway must stop, plus one valid control case.</CardDescription>
            </CardHeader>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Attempt</TableHead>
                  <TableHead>Expected</TableHead>
                  <TableHead>Result</TableHead>
                  <TableHead className="w-12">
                    <span className="sr-only">Pass</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {r.actions.cases.map((c) => (
                  <TableRow key={c.case}>
                    <TableCell>{c.case}</TableCell>
                    <TableCell className="text-muted-foreground">{c.expected}</TableCell>
                    <TableCell className="text-muted-foreground" title={c.reason}>
                      {c.result}
                    </TableCell>
                    <TableCell>{c.pass ? <Check className="size-4 text-risk-low" /> : <X className="size-4 text-risk-critical" />}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>

          <Card className="pb-0">
            <CardHeader>
              <CardTitle>Every report</CardTitle>
              <CardDescription>
                {r.failures.length} failure(s): {r.failures.map((f) => f.id).join(', ') || 'none'}
              </CardDescription>
            </CardHeader>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-20">ID</TableHead>
                  <TableHead className="w-10">
                    <span className="sr-only">Channel</span>
                  </TableHead>
                  <TableHead>Truth</TableHead>
                  <TableHead>Rules</TableHead>
                  <TableHead className="hidden md:table-cell">Model</TableHead>
                  <TableHead>Final</TableHead>
                  <TableHead className="hidden lg:table-cell">Tags</TableHead>
                  <TableHead className="w-12">OK</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {r.per_report.map((x) => (
                  <TableRow key={x.id} className={cn(!x.correct && 'bg-risk-critical/5')}>
                    <TableCell className="font-mono text-xs">{x.id}</TableCell>
                    <TableCell>
                      <ChannelIcon channel={x.channel as Channel} />
                    </TableCell>
                    <TableCell className="text-sm">
                      {x.malicious === true ? 'attack' : x.malicious === false ? 'legit' : 'unclear'}
                      {x.campaign && <span className="text-muted-foreground"> · {x.campaign}</span>}
                    </TableCell>
                    <TableCell>
                      <RiskBadge risk={x.rules_risk} />
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      {x.model_risk ? <RiskBadge risk={x.model_risk} /> : <span className="text-xs text-muted-foreground">{x.llm_status}</span>}
                    </TableCell>
                    <TableCell>
                      <RiskBadge risk={x.final_risk} />
                    </TableCell>
                    <TableCell className="hidden lg:table-cell">
                      <div className="flex flex-wrap gap-1">
                        {x.tags.map((t) => (
                          <Badge key={t} variant="secondary" className="font-normal">
                            {t.replaceAll('_', ' ')}
                          </Badge>
                        ))}
                      </div>
                    </TableCell>
                    <TableCell>{x.correct ? <Check className="size-4 text-risk-low" /> : <X className="size-4 text-risk-critical" />}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        </>
      )}
    </>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4 border-b pb-2 last:border-0 last:pb-0">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-medium tabular-nums">{value}</span>
    </div>
  )
}
