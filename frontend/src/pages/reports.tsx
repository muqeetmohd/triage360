import { useQuery } from '@tanstack/react-query'
import { Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router'

import { ChannelIcon, PageHeader, RiskBadge, StatusBadge, fmtTime, personName } from '@/components/bits'
import { Card } from '@/components/ui/card'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { api, riskRank, RISKS, type Channel, type RiskLabel } from '@/lib/api'

export default function ReportsPage() {
  const navigate = useNavigate()
  const { data, isLoading } = useQuery({ queryKey: ['reports'], queryFn: api.reports })
  const [channels, setChannels] = useState<string[]>([])
  const [minRisk, setMinRisk] = useState<RiskLabel | 'any'>('any')
  const [status, setStatus] = useState('any')
  const [q, setQ] = useState('')

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return (data ?? []).filter(
      (r) =>
        (channels.length === 0 || channels.includes(r.channel)) &&
        (minRisk === 'any' || riskRank(r.risk) >= riskRank(minRisk)) &&
        (status === 'any' || r.status === status) &&
        (!needle ||
          [r.id, r.subject, r.summary, r.reported_by, r.target_department].some((v) => v?.toLowerCase().includes(needle))),
    )
  }, [data, channels, minRisk, status, q])

  return (
    <>
      <PageHeader title="Reports" description="Every reported item, newest first. Click one to see the evidence." />
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <div className="relative lg:w-72">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Search id, subject, summary…"
            className="pl-8"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="Search reports"
          />
        </div>
        <ToggleGroup type="multiple" variant="outline" value={channels} onValueChange={setChannels} aria-label="Channel">
          <ToggleGroupItem value="email">Email</ToggleGroupItem>
          <ToggleGroupItem value="helpdesk">Help desk</ToggleGroupItem>
          <ToggleGroupItem value="teams">Teams</ToggleGroupItem>
        </ToggleGroup>
        <div className="flex gap-3">
          <Select value={minRisk} onValueChange={(v) => setMinRisk(v as RiskLabel | 'any')}>
            <SelectTrigger className="w-40" aria-label="Minimum risk">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="any">Any risk</SelectItem>
              {RISKS.slice(1).map((r) => (
                <SelectItem key={r} value={r}>
                  {r[0].toUpperCase() + r.slice(1)} or higher
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger className="w-44" aria-label="Status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="any">Any status</SelectItem>
              <SelectItem value="pending_model">Model reading</SelectItem>
              <SelectItem value="auto_triaged">Triaged</SelectItem>
              <SelectItem value="manual_queue">Manual queue</SelectItem>
              <SelectItem value="analyst_reviewed">Analyst reviewed</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <span className="text-sm text-muted-foreground lg:ml-auto">
          {rows.length} of {data?.length ?? 0}
        </span>
      </div>
      <Card className="py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-20">ID</TableHead>
              <TableHead className="w-10">
                <span className="sr-only">Channel</span>
              </TableHead>
              <TableHead>Report</TableHead>
              <TableHead className="hidden md:table-cell">Reported by</TableHead>
              <TableHead className="w-16">Time</TableHead>
              <TableHead className="w-28">Risk</TableHead>
              <TableHead className="hidden w-36 sm:table-cell">Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading &&
              Array.from({ length: 6 }).map((_, i) => (
                <TableRow key={i}>
                  <TableCell colSpan={7}>
                    <Skeleton className="h-6 w-full" />
                  </TableCell>
                </TableRow>
              ))}
            {rows.map((r) => (
              <TableRow
                key={r.id}
                className="cursor-pointer"
                onClick={() => navigate(`/reports/${r.id}`)}
              >
                <TableCell className="font-mono text-xs">
                  <Link to={`/reports/${r.id}`} onClick={(e) => e.stopPropagation()} className="hover:underline">
                    {r.id}
                  </Link>
                </TableCell>
                <TableCell>
                  <ChannelIcon channel={r.channel as Channel} />
                </TableCell>
                <TableCell className="max-w-0">
                  <div className="truncate font-medium">{r.subject}</div>
                  <div className="truncate text-xs text-muted-foreground">
                    {r.summary ?? (r.status === 'pending_model' ? 'Model is reading this report…' : '—')}
                  </div>
                </TableCell>
                <TableCell className="hidden text-sm md:table-cell">{personName(r.reported_by)}</TableCell>
                <TableCell className="font-mono text-xs tabular-nums">{fmtTime(r.received_at)}</TableCell>
                <TableCell>
                  <RiskBadge risk={r.risk} />
                </TableCell>
                <TableCell className="hidden sm:table-cell">
                  <StatusBadge status={r.status} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {!isLoading && rows.length === 0 && (
          <Empty className="py-12">
            <EmptyHeader>
              <EmptyTitle>No reports</EmptyTitle>
              <EmptyDescription>
                {data?.length ? 'Nothing matches these filters.' : 'Start a replay on the Overview page.'}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
      </Card>
    </>
  )
}
