import { useQuery } from '@tanstack/react-query'
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Panel,
  Position,
  ReactFlow,
  ReactFlowProvider,
  getNodesBounds,
  getViewportForBounds,
  useReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { toPng } from 'html-to-image'
import {
  Braces,
  Brain,
  Captions,
  Download,
  EyeOff,
  FilePen,
  FlaskConical,
  Globe,
  GitMerge,
  Headset,
  Inbox,
  LayoutDashboard,
  ListChecks,
  LockKeyhole,
  Mail,
  MessageSquare,
  Mic,
  MonitorSmartphone,
  Plug,
  Power,
  Quote,
  Radio,
  RadioTower,
  ScrollText,
  Server,
  Share2,
  UserX,
  ShieldCheck,
  Waypoints,
  X,
  type LucideIcon,
} from 'lucide-react'
import { memo, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'

import { PageHeader, RiskBadge } from '@/components/bits'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { api, type ArchNode, type TraceStep } from '@/lib/api'
import { cn } from '@/lib/utils'

const ICONS: Record<string, LucideIcon> = {
  mail: Mail,
  headset: Headset,
  'message-square': MessageSquare,
  plug: Plug,
  'eye-off': EyeOff,
  'list-checks': ListChecks,
  brain: Brain,
  braces: Braces,
  quote: Quote,
  'shield-check': ShieldCheck,
  inbox: Inbox,
  waypoints: Waypoints,
  'git-merge': GitMerge,
  'file-pen': FilePen,
  'lock-keyhole': LockKeyhole,
  server: Server,
  radio: Radio,
  'monitor-smartphone': MonitorSmartphone,
  'scroll-text': ScrollText,
  'share-2': Share2,
  mic: Mic,
  captions: Captions,
  power: Power,
  'flask-conical': FlaskConical,
  globe: Globe,
  'radio-tower': RadioTower,
  'layout-dashboard': LayoutDashboard,
  'user-x': UserX,
}

/** One colour per component kind, like Langflow's per-category icon colours. */
const KIND: Record<ArchNode['kind'], { label: string; tile: string }> = {
  source: { label: 'Input', tile: 'bg-sky-500/15 text-sky-600 dark:text-sky-400' },
  process: { label: 'Process', tile: 'bg-primary/15 text-primary' },
  model: { label: 'AI model', tile: 'bg-violet-500/15 text-violet-600 dark:text-violet-400' },
  control: { label: 'Control', tile: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400' },
  store: { label: 'Store', tile: 'bg-slate-500/15 text-slate-600 dark:text-slate-300' },
  ui: { label: 'People', tile: 'bg-amber-500/15 text-amber-600 dark:text-amber-400' },
  external: { label: 'Simulated', tile: 'bg-zinc-500/15 text-zinc-600 dark:text-zinc-300' },
  future: { label: 'Future', tile: 'bg-muted text-muted-foreground' },
}

const STATUS_RING: Record<TraceStep['status'], string> = {
  pass: 'ring-2 ring-risk-low',
  raised: 'ring-2 ring-risk-high',
  blocked: 'ring-2 ring-risk-critical',
  fallback: 'ring-2 ring-risk-medium',
  skipped: 'ring-1 ring-dashed ring-muted-foreground/50',
}

type ComponentData = ArchNode & { trace?: TraceStep; dimmed?: boolean; tracing?: boolean }
type ComponentNode = Node<ComponentData, 'component'>
type BoundaryNode = Node<{ label: string; note: string }, 'boundary'>

const ComponentCard = memo(function ComponentCard({ data, selected }: NodeProps<ComponentNode>) {
  const Icon = ICONS[data.icon] ?? Plug
  const kind = KIND[data.kind]
  return (
    <div
      className={cn(
        'w-[250px] rounded-xl border bg-card text-card-foreground shadow-sm transition-[opacity,box-shadow]',
        data.kind === 'future' && 'border-dashed bg-card/60',
        selected && 'ring-2 ring-primary',
        data.trace && STATUS_RING[data.trace.status],
        data.dimmed && 'opacity-35',
      )}
    >
      {(data.inputs?.length ?? 0) > 0 && (
        <Handle type="target" position={Position.Left} className="!size-2.5 !border-2 !border-card !bg-primary" />
      )}
      <div className="flex items-center gap-2 p-3 pb-2">
        <div className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg', kind.tile)}>
          <Icon className="size-4" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm leading-tight font-semibold">{data.label}</div>
          <div className="text-[11px] text-muted-foreground">{kind.label}</div>
        </div>
        {data.trace && (
          <Badge variant="outline" className="h-5 px-1.5 text-[10px] font-normal capitalize">
            {data.trace.status}
          </Badge>
        )}
      </div>
      <p className="line-clamp-2 px-3 text-xs text-muted-foreground">{data.description}</p>
      {(data.inputs?.length || data.outputs?.length) && (
        <div className="mt-2 grid gap-1 border-t px-3 py-2 text-[11px]">
          {data.inputs?.map((i) => (
            <div key={`in-${i}`} className="flex items-center gap-1.5">
              <span className="size-1.5 rounded-full bg-muted-foreground/60" />
              <span className="truncate text-muted-foreground">{i}</span>
            </div>
          ))}
          {data.outputs?.map((o) => (
            <div key={`out-${o}`} className="flex items-center justify-end gap-1.5">
              <span className="truncate font-medium">{o}</span>
              <span className="size-1.5 rounded-full bg-primary" />
            </div>
          ))}
        </div>
      )}
      {data.trace && data.tracing && (
        <div className="border-t px-3 py-2 text-[11px] text-muted-foreground">{data.trace.detail}</div>
      )}
      {(data.outputs?.length ?? 0) > 0 && (
        <Handle type="source" position={Position.Right} className="!size-2.5 !border-2 !border-card !bg-primary" />
      )}
    </div>
  )
})

const BoundaryBox = memo(function BoundaryBox({ data, width, height }: NodeProps<BoundaryNode>) {
  return (
    <div
      style={{ width, height }}
      className="pointer-events-none rounded-2xl border-2 border-dashed border-risk-critical/40 bg-risk-critical/[0.03]"
    >
      <div className="absolute -top-3 left-4 bg-background px-2 text-xs font-medium text-risk-critical">{data.label}</div>
    </div>
  )
})

const nodeTypes = { component: ComponentCard, boundary: BoundaryBox }

function Canvas({ traceId }: { traceId: string | null }) {
  const { data: graph } = useQuery({ queryKey: ['architecture'], queryFn: api.architecture })
  const { data: detail } = useQuery({
    queryKey: ['report', traceId],
    queryFn: () => api.report(traceId!),
    enabled: !!traceId,
  })
  const [selected, setSelected] = useState<ComponentData | null>(null)
  const flow = useReactFlow()

  const traceByNode = useMemo(() => {
    const m = new Map<string, TraceStep>()
    if (!detail) return m
    for (const s of detail.assessment.trace) m.set(s.node, s)
    const src = { email: 'email_src', helpdesk: 'helpdesk_src', teams: 'teams_src' }[detail.report.channel]
    if (src) m.set(src, { node: src, status: 'pass', detail: 'report arrived here', ms: 0 })
    if (detail.campaign_id)
      m.set('linker', { node: 'linker', status: 'raised', detail: `linked into ${detail.campaign_id}`, ms: 0 })
    return m
  }, [detail])

  const { nodes, edges } = useMemo(() => {
    if (!graph) return { nodes: [] as Node[], edges: [] as Edge[] }
    const tracing = traceByNode.size > 0
    const boundaryNodes: BoundaryNode[] = graph.boundaries.map((b) => ({
      id: b.id,
      type: 'boundary',
      position: { x: b.x, y: b.y },
      width: b.width,
      height: b.height,
      data: { label: b.label, note: b.note },
      selectable: false,
      draggable: false,
      zIndex: -1,
    }))
    const compNodes: ComponentNode[] = graph.nodes.map((n) => ({
      id: n.id,
      type: 'component',
      position: { x: n.x, y: n.y },
      data: { ...n, trace: traceByNode.get(n.id), dimmed: tracing && !traceByNode.has(n.id), tracing },
    }))
    const flowEdges: Edge[] = graph.edges.map((e) => {
      const hot = tracing && traceByNode.has(e.source) && traceByNode.has(e.target)
      return {
        id: `${e.source}-${e.target}`,
        source: e.source,
        target: e.target,
        type: 'smoothstep',
        label: e.label,
        animated: hot,
        markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 },
        style: {
          strokeWidth: hot ? 2.5 : 1.5,
          stroke: hot ? 'var(--primary)' : undefined,
          strokeDasharray: e.dashed ? '6 4' : undefined,
          opacity: tracing && !hot ? 0.25 : 1,
        },
      }
    })
    return { nodes: [...boundaryNodes, ...compNodes] as Node[], edges: flowEdges }
  }, [graph, traceByNode])

  const exportPng = async () => {
    const viewport = document.querySelector<HTMLElement>('.react-flow__viewport')
    if (!viewport) return
    const width = 2400
    const height = 1100
    const bounds = getNodesBounds(flow.getNodes())
    const vp = getViewportForBounds(bounds, width, height, 0.2, 2, 0.05)
    const dark = document.documentElement.classList.contains('dark')
    const url = await toPng(viewport, {
      backgroundColor: dark ? '#0a0a0a' : '#ffffff',
      width,
      height,
      style: { width: `${width}px`, height: `${height}px`, transform: `translate(${vp.x}px, ${vp.y}px) scale(${vp.zoom})` },
    })
    const a = document.createElement('a')
    a.download = traceId ? `triage360-trace-${traceId}.png` : 'triage360-architecture.png'
    a.href = url
    a.click()
  }

  return (
    <>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        fitView
        fitViewOptions={{ padding: 0.08 }}
        minZoom={0.15}
        maxZoom={1.75}
        nodesDraggable={false}
        nodesConnectable={false}
        edgesFocusable={false}
        onNodeClick={(_, n) => n.type === 'component' && setSelected(n.data as unknown as ComponentData)}
        aria-label="Triage360 architecture diagram"
      >
        <Background variant={BackgroundVariant.Dots} gap={18} size={1.2} />
        <Controls showInteractive={false} />
        <MiniMap pannable zoomable className="!hidden md:!block" />
        <Panel position="top-right">
          <Button variant="outline" size="sm" onClick={exportPng}>
            <Download /> PNG
          </Button>
        </Panel>
        <Panel position="bottom-center" className="hidden rounded-lg border bg-card/90 px-3 py-2 text-xs shadow-sm backdrop-blur lg:block">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {Object.entries(KIND).map(([k, v]) => (
              <span key={k} className="flex items-center gap-1.5">
                <span className={cn('size-3 rounded', v.tile)} />
                {v.label}
              </span>
            ))}
            <span className="flex items-center gap-1.5">
              <span className="h-3 w-5 rounded border-2 border-dashed border-risk-critical/50" /> Trust boundary
            </span>
          </div>
        </Panel>
      </ReactFlow>
      <Sheet open={!!selected} onOpenChange={(o) => !o && setSelected(null)}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-md">
          {selected && (
            <>
              <SheetHeader>
                <SheetTitle>{selected.label}</SheetTitle>
                <SheetDescription>{selected.description}</SheetDescription>
              </SheetHeader>
              <div className="grid gap-4 px-4 pb-6 text-sm">
                {selected.trace && (
                  <div className="rounded-lg border p-3">
                    <div className="mb-1 text-xs text-muted-foreground">This report at this stage</div>
                    <div className="flex items-center gap-2">
                      <Badge variant="outline" className="capitalize">
                        {selected.trace.status}
                      </Badge>
                      <span>{selected.trace.detail}</span>
                    </div>
                  </div>
                )}
                <Detail label="Technology">{selected.tech}</Detail>
                {!!selected.inputs?.length && <Detail label="Inputs">{selected.inputs.join(', ')}</Detail>}
                {!!selected.outputs?.length && <Detail label="Outputs">{selected.outputs.join(', ')}</Detail>}
                <Separator />
                <div className="grid gap-1.5">
                  <div className="font-medium">Controls</div>
                  <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
                    {selected.controls.map((c) => (
                      <li key={c}>{c}</li>
                    ))}
                  </ul>
                </div>
                <Detail label="Owner">{selected.owner}</Detail>
                <Detail label="If it fails">{selected.failure}</Detail>
                {selected.adr && <Detail label="Decision record">{selected.adr} (docs/adr)</Detail>}
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </>
  )
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-0.5">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div>{children}</div>
    </div>
  )
}

export default function ArchitecturePage() {
  const [params, setParams] = useSearchParams()
  const traceId = params.get('trace')
  const { data: reports } = useQuery({ queryKey: ['reports'], queryFn: api.reports })
  const current = reports?.find((r) => r.id === traceId)

  return (
    <>
      <PageHeader
        title="Architecture"
        description="Read-only map of every component, control and trust boundary. Click a component for details, or trace a report through it."
        actions={
          <div className="flex items-center gap-2">
            <Select
              value={traceId ?? 'none'}
              onValueChange={(v) => setParams(v === 'none' ? {} : { trace: v })}
            >
              <SelectTrigger className="w-64" aria-label="Trace a report">
                <SelectValue placeholder="Trace a report…" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No trace</SelectItem>
                {reports?.map((r) => (
                  <SelectItem key={r.id} value={r.id}>
                    {r.id} · {r.subject?.slice(0, 32)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {traceId && (
              <Button variant="ghost" size="icon" aria-label="Clear trace" onClick={() => setParams({})}>
                <X />
              </Button>
            )}
          </div>
        }
      />
      {current && (
        <div className="-mt-2 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          Tracing <span className="font-mono text-foreground">{current.id}</span>
          <RiskBadge risk={current.risk} />
          <span>Green ring: passed · orange: raised risk · red: blocked · amber: fell back · dashed: skipped.</span>
        </div>
      )}
      <div className="h-[calc(100svh-13rem)] min-h-[520px] overflow-hidden rounded-xl border bg-muted/20">
        <ReactFlowProvider>
          <Canvas traceId={traceId} />
        </ReactFlowProvider>
      </div>
    </>
  )
}
