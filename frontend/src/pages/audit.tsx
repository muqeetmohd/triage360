import { useMutation, useQuery } from '@tanstack/react-query'
import { ShieldCheck, ShieldX } from 'lucide-react'

import { PageHeader, personName } from '@/components/bits'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { api } from '@/lib/api'
import { PEOPLE } from '@/lib/identity'

const tone = (event: string) =>
  event.includes('blocked') || event.includes('denied')
    ? 'destructive'
    : event.startsWith('action.') || event.startsWith('report.risk')
      ? 'default'
      : 'secondary'

export default function AuditPage() {
  const { data } = useQuery({ queryKey: ['audit'], queryFn: api.audit, refetchInterval: 5000 })
  const verify = useMutation({ mutationFn: api.verifyAudit })
  const check = verify.data

  return (
    <>
      <PageHeader
        title="Audit log"
        description="Append-only. Each entry carries the hash of the one before it, so any edit breaks the chain."
        actions={
          <Button onClick={() => verify.mutate()} disabled={verify.isPending}>
            <ShieldCheck /> Verify chain
          </Button>
        }
      />
      {check && (
        <Alert variant={check.ok ? 'default' : 'destructive'}>
          {check.ok ? <ShieldCheck /> : <ShieldX />}
          <AlertTitle>
            {check.ok ? `Chain intact: ${check.checked} entries checked` : `Chain broken at entry ${check.first_bad_seq}`}
          </AlertTitle>
          <AlertDescription>
            {check.ok ? 'No entry has been changed or removed.' : check.reason}
          </AlertDescription>
        </Alert>
      )}
      <Card className="py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-14">#</TableHead>
              <TableHead className="w-24">Time</TableHead>
              <TableHead className="w-32">Who</TableHead>
              <TableHead>Event</TableHead>
              <TableHead className="hidden lg:table-cell">Details</TableHead>
              <TableHead className="hidden w-28 md:table-cell">Hash</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {(data ?? []).map((e) => (
              <TableRow key={e.seq}>
                <TableCell className="font-mono text-xs tabular-nums">{e.seq}</TableCell>
                <TableCell className="font-mono text-xs tabular-nums">
                  {new Date(e.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                </TableCell>
                <TableCell className="text-sm">{e.actor.includes('.') || PEOPLE.some((p) => p.actor === e.actor) ? personName(e.actor) : e.actor}</TableCell>
                <TableCell>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={tone(e.event)} className="font-mono text-[11px] font-normal">
                      {e.event}
                    </Badge>
                    {e.ref && <span className="font-mono text-xs text-muted-foreground">{e.ref}</span>}
                  </div>
                </TableCell>
                <TableCell className="hidden max-w-0 lg:table-cell">
                  <span className="block truncate font-mono text-xs text-muted-foreground" title={JSON.stringify(e.payload)}>
                    {JSON.stringify(e.payload)}
                  </span>
                </TableCell>
                <TableCell className="hidden font-mono text-xs text-muted-foreground md:table-cell" title={e.hash}>
                  {e.hash.slice(0, 10)}…
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
    </>
  )
}
