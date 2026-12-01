import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, Play, Power, RotateCcw, Square } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'

import { ChannelIcon, PageHeader, RiskBadge, Stat, fmtTime } from '@/components/bits'
import { useLive } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Label } from '@/components/ui/label'
import { Progress } from '@/components/ui/progress'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { api, type Channel, type RiskLabel } from '@/lib/api'
import type { LiveEvent } from '@/lib/events'
import { useIdentity } from '@/lib/identity'

function ReplayCard() {
  const qc = useQueryClient()
  const { data: scenarios } = useQuery({ queryKey: ['scenarios'], queryFn: api.scenarios })
  const { data: health } = useQuery({ queryKey: ['health'], queryFn: api.health, refetchInterval: 4000 })
  const [scenario, setScenario] = useState('demo')
  const [speed, setSpeed] = useState('60')
  const replay = (health?.replay ?? {}) as { running?: boolean; done?: number; total?: number; sim_time?: string }

  const start = useMutation({
    mutationFn: () => api.startReplay(scenario, Number(speed)),
    onSuccess: () => {
      qc.invalidateQueries()
      toast.success('Replay started', { description: scenarios?.[scenario]?.name })
    },
    onError: (e) => toast.error(String(e.message)),
  })
  const stop = useMutation({ mutationFn: api.stopReplay, onSuccess: () => qc.invalidateQueries({ queryKey: ['health'] }) })
  const reset = useMutation({
    mutationFn: api.reset,
    onSuccess: () => {
      qc.invalidateQueries()
      toast('Demo data cleared', { description: 'The audit log is kept: it is append-only.' })
    },
  })

  return (
    <Card>
      <CardHeader>
        <CardTitle>Live replay</CardTitle>
        <CardDescription>Plays reported items as if they were arriving now, on a sped-up clock.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="scenario">Scenario</Label>
            <Select value={scenario} onValueChange={setScenario} disabled={replay.running}>
              <SelectTrigger id="scenario" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(scenarios ?? {}).map(([k, v]) => (
                  <SelectItem key={k} value={k}>
                    {v.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="speed">Speed</Label>
            <Select value={speed} onValueChange={setSpeed} disabled={replay.running}>
              <SelectTrigger id="speed" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="30">30× (1 min = 2 s)</SelectItem>
                <SelectItem value="60">60× (1 min = 1 s)</SelectItem>
                <SelectItem value="180">180× (fast)</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        <p className="text-sm text-muted-foreground">{scenarios?.[scenario]?.description}</p>
        {(replay.running || (replay.done ?? 0) > 0) && (
          <div className="grid gap-1.5">
            <div className="flex justify-between text-xs text-muted-foreground tabular-nums">
              <span>{replay.sim_time ? `Simulated time ${fmtTime(replay.sim_time)}` : 'Starting…'}</span>
              <span>
                {replay.done ?? 0} of {replay.total ?? 0} reports
              </span>
            </div>
            <Progress value={replay.total ? (100 * (replay.done ?? 0)) / replay.total : 0} />
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {replay.running ? (
            <Button variant="outline" onClick={() => stop.mutate()}>
              <Square /> Stop
            </Button>
          ) : (
            <Button onClick={() => start.mutate()} disabled={start.isPending}>
              <Play /> Start replay
            </Button>
          )}
          <Button variant="ghost" onClick={() => reset.mutate()} disabled={replay.running}>
            <RotateCcw /> Clear demo data
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

function ModelSwitchCard() {
  const qc = useQueryClient()
  const { me } = useIdentity()
  const { data: health } = useQuery({ queryKey: ['health'], queryFn: api.health })
  const on = health?.provider !== 'off'
  const change = useMutation({
    mutationFn: (provider: 'ollama' | 'anthropic' | 'off' | 'recorded') =>
      api.setProvider({ actor: me.actor, role: me.role, provider }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['health'] })
      toast(r.provider === 'off' ? 'Model switched off' : 'Model switched on', {
        description: r.provider === 'off' ? 'New reports: rules only, then the manual queue.' : undefined,
      })
    },
    onError: (e) => toast.error('Not allowed', { description: e.message }),
  })
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Power className="size-4" /> Model kill switch
        </CardTitle>
        <CardDescription>
          With the model off, every new report is scored by the rules and goes to the manual queue. Nothing is lost.
        </CardDescription>
        <CardAction>
          <Switch
            checked={on}
            disabled={change.isPending || !health}
            onCheckedChange={(v) =>
              change.mutate(v ? ((health?.default_provider ?? 'ollama') as 'ollama' | 'anthropic' | 'recorded') : 'off')
            }
            aria-label="Language model on or off"
          />
        </CardAction>
      </CardHeader>
      <CardContent className="text-sm text-muted-foreground">
        {on ? `On: ${health?.model ?? '…'}${health?.thinking ? ' (thinking)' : ''}` : 'Off: rules only'}
        {me.role !== 'analyst' && <span className="block text-xs">Only an analyst can change this.</span>}
      </CardContent>
    </Card>
  )
}

function describe(ev: LiveEvent): { text: string; risk?: RiskLabel; href?: string } | null {
  switch (ev.type) {
    case 'report':
      return { text: `${ev.id} arrived (${ev.channel}) · rules say ${ev.risk}`, risk: ev.risk as RiskLabel, href: `/reports/${ev.id}` }
    case 'assessment':
      return { text: `${ev.id} assessed · ${ev.risk} · ${String(ev.status).replace('_', ' ')}`, risk: ev.risk as RiskLabel, href: `/reports/${ev.id}` }
    case 'campaign':
      return ev.name ? { text: `${ev.new ? 'New campaign' : 'Campaign updated'}: ${ev.name}`, risk: ev.risk as RiskLabel, href: `/campaigns/${ev.id}` } : null
    case 'helpdesk_alert':
      return { text: `Help-desk alert on ${ev.report_id}: matches ${ev.campaign_name}`, risk: 'critical', href: '/helpdesk' }
    case 'action':
      return { text: `Action ${String(ev.status)}: ${String(ev.id).split(':')[1]}` }
    case 'model_started':
      return { text: `Model reading ${ev.id}…` }
    default:
      return null
  }
}

export default function OverviewPage() {
  const { feed } = useLive()
  const reports = useQuery({ queryKey: ['reports'], queryFn: api.reports })
  const campaigns = useQuery({ queryKey: ['campaigns'], queryFn: api.campaigns })
  const alerts = useQuery({ queryKey: ['alerts'], queryFn: api.alerts })
  const rows = reports.data ?? []
  const active = (campaigns.data ?? []).filter((c) => c.status === 'active')

  return (
    <>
      <PageHeader
        title="Overview"
        description="Reports from email, the help desk and Teams, linked into campaigns while they are still happening."
      />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat title="Reports" value={rows.length} />
        <Stat title="High or critical" value={rows.filter((r) => r.risk === 'high' || r.risk === 'critical').length} />
        <Stat title="Active campaigns" value={active.length} />
        <Stat title="Manual queue" value={rows.filter((r) => r.status === 'manual_queue').length} hint="needs a person" />
        <Stat title="Help-desk alerts" value={alerts.data?.length ?? 0} />
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-6">
          <ReplayCard />
          <ModelSwitchCard />
        </div>
        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Active campaigns</CardTitle>
              <CardAction>
                <Button variant="ghost" size="sm" asChild>
                  <Link to="/campaigns">
                    All <ArrowRight />
                  </Link>
                </Button>
              </CardAction>
            </CardHeader>
            <CardContent className="flex flex-col gap-2">
              {active.length === 0 && (
                <Empty className="border border-dashed py-8">
                  <EmptyHeader>
                    <EmptyTitle>No campaigns yet</EmptyTitle>
                    <EmptyDescription>Start the replay to watch reports link up.</EmptyDescription>
                  </EmptyHeader>
                </Empty>
              )}
              {active.map((c) => (
                <Link
                  key={c.id}
                  to={`/campaigns/${c.id}`}
                  className="flex items-center gap-3 rounded-lg border p-3 transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{c.name}</div>
                    <div className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
                      {c.channels.map((ch) => (
                        <ChannelIcon key={ch} channel={ch as Channel} className="[&_svg]:size-3.5" />
                      ))}
                      <span>
                        {c.report_ids.length} reports · since {fmtTime(c.first_seen)}
                      </span>
                    </div>
                  </div>
                  <RiskBadge risk={c.risk} />
                </Link>
              ))}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Live feed</CardTitle>
              <CardDescription>Events pushed from the server as they happen.</CardDescription>
            </CardHeader>
            <CardContent>
              <ScrollArea className="h-72 pr-3">
                <ol className="flex flex-col gap-1.5 text-sm">
                  {feed.length === 0 && <li className="text-muted-foreground">Waiting for events…</li>}
                  {feed.map((ev, i) => {
                    const d = describe(ev)
                    if (!d) return null
                    const body = (
                      <span className="flex items-start gap-2">
                        <span className="w-12 shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
                          {fmtTime(ev.at)}
                        </span>
                        <span className="min-w-0 flex-1">{d.text}</span>
                        {d.risk && <RiskBadge risk={d.risk} className="shrink-0" />}
                      </span>
                    )
                    return (
                      <li key={`${ev.at}-${i}`}>
                        {d.href ? (
                          <Link to={d.href} className="block rounded px-1 py-0.5 hover:bg-muted/60">
                            {body}
                          </Link>
                        ) : (
                          <div className="px-1 py-0.5">{body}</div>
                        )}
                      </li>
                    )
                  })}
                </ol>
              </ScrollArea>
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  )
}
