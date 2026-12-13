/* eslint-disable react-refresh/only-export-components */
import { useQuery } from '@tanstack/react-query'
import {
  Activity,
  BookOpenText,
  Check,
  ChevronsUpDown,
  FlaskConical,
  Headset,
  Inbox,
  LayoutDashboard,
  Moon,
  Network,
  ScrollText,
  ShieldHalf,
  Sun,
  Workflow,
  MonitorPlay,
} from 'lucide-react'
import { useTheme } from 'next-themes'
import { createContext, useContext } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Separator } from '@/components/ui/separator'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
} from '@/components/ui/sidebar'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { api } from '@/lib/api'
import { useLiveEvents, type LiveEvent } from '@/lib/events'
import { PEOPLE, useIdentity } from '@/lib/identity'
import { cn } from '@/lib/utils'

const LiveCtx = createContext<{ feed: LiveEvent[]; connected: boolean }>({ feed: [], connected: false })
export const useLive = () => useContext(LiveCtx)

const NAV = [
  {
    label: 'Operate',
    items: [
      { to: '/command', label: 'Command Center', icon: MonitorPlay },
      { to: '/', label: 'Overview', icon: LayoutDashboard },
      { to: '/reports', label: 'Reports', icon: Inbox, badge: 'manual' as const },
      { to: '/campaigns', label: 'Campaigns', icon: Workflow, badge: 'campaigns' as const },
      { to: '/helpdesk', label: 'Help desk console', icon: Headset, badge: 'alerts' as const },
    ],
  },
  {
    label: 'Explain',
    items: [
      { to: '/architecture', label: 'Architecture', icon: Network },
      { to: '/evaluation', label: 'Evaluation', icon: FlaskConical },
      { to: '/audit', label: 'Audit log', icon: ScrollText },
      { to: '/process-log', label: 'Process log', icon: BookOpenText },
    ],
  },
]

function useCounts() {
  const reports = useQuery({ queryKey: ['reports'], queryFn: api.reports })
  const campaigns = useQuery({ queryKey: ['campaigns'], queryFn: api.campaigns })
  const alerts = useQuery({ queryKey: ['alerts'], queryFn: api.alerts })
  return {
    manual: reports.data?.filter((r) => r.status === 'manual_queue').length ?? 0,
    campaigns: campaigns.data?.filter((c) => c.status === 'active').length ?? 0,
    alerts: alerts.data?.length ?? 0,
  }
}

function IdentitySwitcher() {
  const { me, setMe } = useIdentity()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <SidebarMenuButton size="lg" className="data-[state=open]:bg-sidebar-accent">
          <div className="flex size-8 items-center justify-center rounded-lg bg-sidebar-primary/15 text-xs font-semibold text-sidebar-primary">
            {me.label
              .split(' ')
              .slice(0, 2)
              .map((w) => w[0])
              .join('')}
          </div>
          <div className="grid flex-1 text-left text-sm leading-tight">
            <span className="truncate font-medium">{me.label.split(' · ')[0]}</span>
            <span className="truncate text-xs text-muted-foreground capitalize">{me.role}</span>
          </div>
          <ChevronsUpDown className="ml-auto size-4" />
        </SidebarMenuButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="w-64">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
          Simulated sign-in (no real accounts)
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {PEOPLE.map((p) => (
          <DropdownMenuItem key={p.actor} onClick={() => setMe(p)}>
            <span className="flex-1">{p.label}</span>
            {p.actor === me.actor && <Check className="size-4" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function AppSidebar() {
  const counts = useCounts()
  const { pathname } = useLocation()
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild>
              <NavLink to="/">
                <div className="flex size-8 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground">
                  <ShieldHalf className="size-4" />
                </div>
                <div className="grid flex-1 text-left text-sm leading-tight">
                  <span className="truncate font-semibold">Triage360</span>
                  <span className="truncate text-xs text-muted-foreground">Northwind Logistics SOC</span>
                </div>
              </NavLink>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        {NAV.map((group) => (
          <SidebarGroup key={group.label}>
            <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {group.items.map((item) => {
                  const active = item.to === '/' ? pathname === '/' : pathname.startsWith(item.to)
                  const count = 'badge' in item && item.badge ? counts[item.badge] : 0
                  return (
                    <SidebarMenuItem key={item.to}>
                      <SidebarMenuButton asChild isActive={active} tooltip={item.label}>
                        <NavLink to={item.to}>
                          <item.icon />
                          <span>{item.label}</span>
                        </NavLink>
                      </SidebarMenuButton>
                      {count > 0 && <SidebarMenuBadge>{count}</SidebarMenuBadge>}
                    </SidebarMenuItem>
                  )
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <IdentitySwitcher />
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}

function ModeToggle() {
  const { resolvedTheme, setTheme } = useTheme()
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label="Toggle dark mode"
      onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
    >
      <Sun className="size-4 scale-100 rotate-0 transition-transform dark:scale-0 dark:-rotate-90" />
      <Moon className="absolute size-4 scale-0 rotate-90 transition-transform dark:scale-100 dark:rotate-0" />
    </Button>
  )
}

function SystemStatus({ connected }: { connected: boolean }) {
  const { data } = useQuery({ queryKey: ['health'], queryFn: api.health, refetchInterval: 15000 })
  const replay = (data?.replay ?? {}) as { running?: boolean; sim_time?: string }
  const sim = replay.sim_time
  const modelOk = data && (data.provider === 'off' || data.provider === 'recorded' || data.ollama_reachable)
  return (
    <div className="flex items-center gap-2 text-xs">
      {replay.running && sim && (
        <Badge variant="secondary" className="gap-1.5 font-mono font-normal tabular-nums">
          <Activity className="size-3 animate-pulse text-primary" />
          sim {new Date(sim).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </Badge>
      )}
      {data && data.pending_model > 0 && (
        <Badge variant="outline" className="font-normal">
          model reading {data.pending_model}
        </Badge>
      )}
      <Tooltip>
        <TooltipTrigger asChild>
          <Badge variant="outline" className="hidden gap-1.5 font-normal sm:inline-flex">
            <span className={cn('size-1.5 rounded-full', modelOk ? 'bg-risk-low' : 'bg-risk-critical')} />
            {data ? (data.provider === 'off' ? 'model off' : data.model_label) : '…'}
          </Badge>
        </TooltipTrigger>
        <TooltipContent>
          {data?.provider === 'off'
            ? 'Language model switched off: rules only, manual queue'
            : `Provider ${data?.provider}${data?.thinking ? ' · thinking on' : ''}`}
        </TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <span
            className={cn('size-2 rounded-full', connected ? 'bg-risk-low' : 'bg-muted-foreground/40')}
            aria-label={connected ? 'Live updates connected' : 'Live updates disconnected'}
          />
        </TooltipTrigger>
        <TooltipContent>{connected ? 'Live updates connected' : 'Reconnecting…'}</TooltipContent>
      </Tooltip>
    </div>
  )
}

export function Layout() {
  const live = useLiveEvents()
  return (
    <LiveCtx.Provider value={live}>
      <SidebarProvider>
        <AppSidebar />
        <SidebarInset className="min-w-0">
          <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center gap-2 border-b bg-background/80 px-4 backdrop-blur">
            <SidebarTrigger className="-ml-1" />
            <Separator orientation="vertical" className="mr-1 data-[orientation=vertical]:h-4" />
            <span className="truncate text-sm text-muted-foreground">Cross-channel social-engineering triage</span>
            <div className="ml-auto flex items-center gap-2">
              <SystemStatus connected={live.connected} />
              <ModeToggle />
            </div>
          </header>
          <main className="mx-auto flex w-full max-w-7xl min-w-0 flex-1 flex-col gap-6 p-4 md:p-6">
            <Outlet />
          </main>
        </SidebarInset>
      </SidebarProvider>
    </LiveCtx.Provider>
  )
}
