import { useMutation, useQuery } from '@tanstack/react-query'
import { ArrowLeft, ChevronDown, Clapperboard, Clock, Landmark, MailWarning, Play, Power, RotateCcw, ShieldCheck, ShieldX } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'

import { AttackMap } from '@/components/attack-map'
import { CaptionBar } from '@/components/caption-bar'
import { LiveCallPanel } from '@/components/live-call'
import { PipelineFlow } from '@/components/pipeline-flow'
import { CompliancePanel } from '@/components/compliance-panel'
import { Spotlight } from '@/components/spotlight'
import { StoryIntro } from '@/components/story-intro'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { api, type Kpis } from '@/lib/api'
import { useLiveEvents } from '@/lib/events'
import { useIdentity } from '@/lib/identity'
import { cn } from '@/lib/utils'

/**
 * The projector view for the showcase: the live call, the attack forming across channels,
 * the architecture lighting up, and the numbers leadership cares about, on one screen.
 */
export default function CommandPage() {
  const { feed, connected } = useLiveEvents(80, { toasts: false })
  const reports = useQuery({ queryKey: ['reports'], queryFn: api.reports })
  const campaigns = useQuery({ queryKey: ['campaigns'], queryFn: api.campaigns })
  const call = useQuery({ queryKey: ['call'], queryFn: api.currentCall })
  const health = useQuery({ queryKey: ['health'], queryFn: api.health, refetchInterval: 10_000 })
  const kpis = useQuery({ queryKey: ['kpis'], queryFn: api.kpis, refetchInterval: 10_000 })
  const alerts = useQuery({ queryKey: ['alerts'], queryFn: api.alerts })
  const [intro, setIntro] = useState(false)
  const [spot, setSpot] = useState<string | null>(null)
  const [complianceOpen, setComplianceOpen] = useState(false)
  const replay = (health.data?.replay ?? {}) as { manual?: boolean; step?: number; steps?: number; busy?: boolean; spotlight?: string[] }

  // the demo's key reports open their message preview as they arrive
  const seenSpot = useRef<Set<unknown>>(new Set())
  const spotTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => {
    const ids = replay.spotlight ?? []
    const ev = feed.find((e) => e.type === 'report' && ids.includes(String(e.id)) && !seenSpot.current.has(e))
    if (!ev) return
    seenSpot.current.add(ev)
    // not cancelled by later events: the assessment and campaign events arrive right behind it
    clearTimeout(spotTimer.current)
    spotTimer.current = setTimeout(() => setSpot(String(ev.id)), 700)
  }, [feed, replay.spotlight])
  useEffect(() => () => clearTimeout(spotTimer.current), [])

  // presenter keys: → (or a clicker's PageDown) closes a preview, else delivers the next step
  const next = useMutation({ mutationFn: api.replayNext })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (intro || complianceOpen || el.closest('input, textarea, [contenteditable]')) return
      if (e.key === 'Escape' && spot) setSpot(null)
      if (e.key !== 'ArrowRight' && e.key !== 'PageDown') return
      e.preventDefault()
      if (spot) setSpot(null)
      else if (replay.manual && (replay.step ?? 0) < (replay.steps ?? 0) && !replay.busy && !next.isPending) next.mutate()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [intro, complianceOpen, spot, replay.manual, replay.step, replay.steps, replay.busy, next])
  // focus moment: when the help desk is warned, everything except the call fades back for a few seconds
  const [focus, setFocus] = useState(false)
  const focusTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const onAlert = useCallback(() => {
    setFocus(true)
    clearTimeout(focusTimer.current)
    focusTimer.current = setTimeout(() => setFocus(false), 6000)
  }, [])

  const simTime =
    (call.data && !call.data.ended_at ? call.data.sim_time : undefined) ??
    (feed.find((e) => e.type === 'clock')?.sim_time as string | undefined) ??
    (health.data?.replay?.sim_time as string | undefined)

  return (
    <div className="flex h-dvh flex-col gap-3 overflow-hidden bg-background p-4">
      {intro && <StoryIntro onClose={() => setIntro(false)} />}
      {spot && <Spotlight reportId={spot} onClose={() => setSpot(null)} />}
      {complianceOpen && <CompliancePanel onClose={() => setComplianceOpen(false)} />}
      <TopBar
        connected={connected}
        simTime={simTime}
        onIntro={() => setIntro(true)}
        onCompliance={() => setComplianceOpen(true)}
        onSpot={(id) => setTimeout(() => setSpot(id), 600)}
        stepLabel={replay.manual ? `Morning: step ${replay.step ?? 0} of ${replay.steps ?? 0}${(replay.step ?? 0) < (replay.steps ?? 0) ? ' · press →' : ' · done'}` : undefined}
      />
      <CaptionBar feed={feed} campaigns={campaigns.data ?? []} onAlert={onAlert} />
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1.35fr)_minmax(0,0.8fr)]">
        <Panel title="Live call" subtitle="What the help-desk agent sees, as it happens" highlight={focus}>
          <LiveCallPanel stage />
        </Panel>
        <Panel title="Attacks across channels" subtitle="Each dot is a message or a call. Lines join the ones from the same attack." dim={focus}>
          <AttackMap
            reports={reports.data ?? []}
            campaigns={campaigns.data ?? []}
            call={call.data ?? null}
            alerts={alerts.data ?? []}
            stage
            onSelect={setSpot}
          />
        </Panel>
        <Panel title="Architecture, live" subtitle="Each step lights up as a message passes through it" scroll dim={focus}>
          <PipelineFlow feed={feed} modelLabel={health.data?.model_label ?? undefined} namesMasked={health.data?.pii_model === 'on'} />
        </Panel>
      </div>
      <KpiStrip k={kpis.data} />
    </div>
  )
}

function Panel({
  title,
  subtitle,
  children,
  scroll,
  dim,
  highlight,
}: {
  title: string
  subtitle: string
  children: ReactNode
  scroll?: boolean
  dim?: boolean
  highlight?: boolean
}) {
  return (
    <section
      className={cn(
        'flex min-h-0 flex-col rounded-xl border bg-card p-4 shadow-sm transition-all duration-700',
        dim && 'opacity-25',
        highlight && 'border-risk-critical ring-4 ring-risk-critical/30',
      )}
    >
      <header className="mb-3">
        <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
        <p className="text-sm text-muted-foreground">{subtitle}</p>
      </header>
      <div className={cn('min-h-0 flex-1', scroll && 'overflow-y-auto pr-1')}>{children}</div>
    </section>
  )
}

function TopBar({
  connected,
  simTime,
  onIntro,
  onCompliance,
  onSpot,
  stepLabel,
}: {
  connected: boolean
  simTime?: string
  onIntro: () => void
  onCompliance: () => void
  onSpot: (id: string) => void
  stepLabel?: string
}) {
  const { me } = useIdentity()
  const health = useQuery({ queryKey: ['health'], queryFn: api.health })
  const chain = useQuery({ queryKey: ['audit-verify'], queryFn: api.verifyAudit, refetchInterval: 15_000 })
  const on = health.data?.provider !== 'off'

  const toggle = useMutation({
    mutationFn: (v: boolean) =>
      api.setProvider({
        actor: me.actor,
        role: me.role,
        provider: v ? ((health.data?.default_provider ?? 'ollama') as 'ollama' | 'anthropic' | 'gemini' | 'recorded') : 'off',
      }),
    onSuccess: () => void health.refetch(),
    onError: (e) => toast.error('Only an analyst can use the off switch', { description: String(e) }),
  })
  const start = useMutation({
    mutationFn: () => api.startReplay('demo_live', 60, true),
    onError: (e) => toast.error('Could not start the demo', { description: String(e) }),
  })
  const startAuto = useMutation({
    mutationFn: () => api.startReplay('demo_live', 60),
    onError: (e) => toast.error('Could not start the demo', { description: String(e) }),
  })
  const reset = useMutation({ mutationFn: api.reset })
  // backup for the day: if the live AI is slow, replay our recorded run of the same model (Reset undoes it)
  const recorded = useMutation({
    mutationFn: () => api.setProvider({ actor: me.actor, role: me.role, provider: 'recorded' }),
    onSuccess: () => void health.refetch(),
    onError: (e) => toast.error('Could not switch to the recorded run', { description: String(e) }),
  })
  const trick = useMutation({
    mutationFn: () => api.inject('E-141'),
    onSuccess: (r) => onSpot(r.id),
    onError: (e) => toast.error('Could not send the email', { description: String(e) }),
  })

  return (
    <header className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <Link to="/" className="text-muted-foreground hover:text-foreground" aria-label="Back to the console">
        <ArrowLeft className="size-4" />
      </Link>
      <div>
        <h1 className="text-xl leading-tight font-bold tracking-tight">Triage360 · Command Center</h1>
        <p className="text-xs text-muted-foreground">Northwind Logistics (fictional) · synthetic data · every action simulated</p>
      </div>
      <span className="flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-mono text-sm">
        <Clock className="size-3.5 text-muted-foreground" />
        {simTime
          ? new Date(simTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/New_York' })
          : '--:--'}
      </span>
      <span className={cn('size-2 rounded-full', connected ? 'bg-emerald-500' : 'bg-risk-critical')} title={connected ? 'live' : 'disconnected'} />
      {stepLabel && <span className="rounded-md bg-muted px-2.5 py-1 text-sm font-medium">{stepLabel}</span>}

      <div className="ml-auto flex flex-wrap items-center gap-2 text-xs">
        <Button size="sm" variant="outline" className="h-7 gap-1.5" onClick={onCompliance}>
          <Landmark className="size-3.5" /> Compliance
        </Button>
        {/* live story matching needs the local embedding model: say so before the demo, not during it */}
        {health.data && !health.data.ollama_reachable && health.data.embed_model !== 'off' && health.data.provider !== 'recorded' && (
          <span className="rounded-md border border-risk-critical bg-risk-critical/10 px-2 py-1 font-semibold text-risk-critical">
            Story matching off: open the Ollama app
          </span>
        )}
        <Chip label="Owner" value="CISO" />
        <Chip label="Risk tier" value="High" />
        <Tooltip>
          <TooltipTrigger asChild>
            <span
              className={cn(
                'flex items-center gap-1 rounded-md border px-2 py-1',
                chain.data?.ok === false ? 'border-risk-critical text-risk-critical' : 'text-emerald-600 dark:text-emerald-400',
              )}
            >
              {chain.data?.ok === false ? <ShieldX className="size-3.5" /> : <ShieldCheck className="size-3.5" />}
              audit log {chain.data ? (chain.data.ok ? 'verified' : 'BROKEN') : '…'}
            </span>
          </TooltipTrigger>
          <TooltipContent>Every decision is hash-chained; editing any past entry breaks the chain.</TooltipContent>
        </Tooltip>
        <label
          className={cn(
            'flex items-center gap-2 rounded-md border px-2 py-1 font-medium',
            !on && 'border-risk-critical bg-risk-critical/10 text-risk-critical',
          )}
        >
          <Power className="size-3.5" /> Triage360 AI {on ? 'on' : 'off'}
          <Switch checked={on} onCheckedChange={(v) => toggle.mutate(v)} size="sm" aria-label="AI off switch" />
        </label>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="ghost" className="h-7 gap-1 text-muted-foreground">
              Demo <ChevronDown className="size-3" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={onIntro}>
              <Clapperboard /> Intro story
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => start.mutate()} disabled={start.isPending}>
              <Play /> Play the morning (step by step, press →)
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => startAuto.mutate()} disabled={startAuto.isPending}>
              <Play /> Play the morning (automatic)
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => trick.mutate()} disabled={trick.isPending}>
              <MailWarning /> Send trick email
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => recorded.mutate()} disabled={health.data?.provider === 'recorded'}>
              <Power /> Backup: use the recorded AI run
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => reset.mutate()}>
              <RotateCcw /> Reset
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  )
}

function Chip({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <span className={cn('rounded-md border px-2 py-1', warn && 'border-risk-critical text-risk-critical')}>
      <span className="text-muted-foreground">{label}: </span>
      <span className="font-medium">{value}</span>
    </span>
  )
}

function KpiStrip({ k }: { k?: Kpis }) {
  const live = k?.helpdesk.latest_live_alert
  const blocked = (k?.humans.unsafe_requests_refused ?? 0) + (k?.safety.injection_blocked.length ?? 0)
  const tiles: { label: string; value: string; sub: string; tone?: 'good' | 'bad' }[] = [
    {
      label: 'Attacks found',
      value: String(k?.campaigns.total ?? 0),
      sub: k?.campaigns.cross_channel ? `${k.campaigns.cross_channel} across several channels` : 'from everything screened so far',
      tone: (k?.campaigns.total ?? 0) > 0 ? 'bad' : undefined,
    },
    {
      label: 'Help desk warned',
      value: `${k?.helpdesk.live_calls_warned ?? 0} of ${k?.helpdesk.live_calls ?? 0} calls`,
      sub: k?.helpdesk.live_calls_refused ? `${k.helpdesk.live_calls_refused} risky reset refused` : 'only calls asking for something risky',
      tone: (k?.helpdesk.live_calls_warned ?? 0) > 0 ? 'good' : undefined,
    },
    {
      label: 'Warning speed',
      value: live?.stt_ms != null ? `${((live.stt_ms + live.check_ms) / 1000).toFixed(1)} s` : '—',
      sub: 'after the caller finished the sentence',
    },
    {
      label: 'Unsafe things blocked',
      value: String(blocked),
      sub: 'AI tricks and unsafe approvals refused',
      tone: blocked > 0 ? 'good' : undefined,
    },
  ]
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      {tiles.map((t) => (
        <div
          key={t.label}
          className={cn(
            'rounded-xl border bg-card px-5 py-3',
            t.tone === 'good' && 'border-emerald-500/50',
            t.tone === 'bad' && 'border-risk-critical/50',
          )}
        >
          <p className="text-sm text-muted-foreground">{t.label}</p>
          <p className="text-3xl leading-tight font-bold tabular-nums">{t.value}</p>
          <p className="truncate text-sm text-muted-foreground">{t.sub}</p>
        </div>
      ))}
    </div>
  )
}
