import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Ban, Check, CheckCheck, Link2, Lock, X } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { toast } from 'sonner'

import { ChannelIcon, PageHeader, RiskBadge, StatusBadge, fmtTime, personName } from '@/components/bits'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { api, type Channel, type Link as CampaignLink, type ProposedAction } from '@/lib/api'
import { useIdentity } from '@/lib/identity'

const ACTION_LABEL: Record<string, string> = {
  warn_helpdesk: 'Warn the help desk',
  purge_email: 'Remove the fake emails',
  block_teams_account: 'Block outside Teams account',
  notify_group: 'Heads-up to the targeted team',
}

function DecisionDialog({
  action,
  decision,
  onClose,
}: {
  action: ProposedAction | null
  decision: 'approve' | 'reject'
  onClose: () => void
}) {
  const qc = useQueryClient()
  const { me } = useIdentity()
  const [reason, setReason] = useState('')
  const m = useMutation({
    mutationFn: () => api.decideAction(action!.id, { actor: me.actor, role: me.role, decision, reason }),
    onSuccess: (a) => {
      qc.invalidateQueries({ queryKey: ['campaign'] })
      toast.success(a.status === 'executed' ? 'Approved and run (simulated)' : 'Rejected', {
        description: 'Recorded in the audit log.',
      })
      setReason('')
      onClose()
    },
    onError: (e) => toast.error('Stopped by the action gateway', { description: e.message }),
  })
  return (
    <Dialog open={!!action} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {decision === 'approve' ? 'Approve' : 'Reject'}: {action && ACTION_LABEL[action.kind]}
          </DialogTitle>
          <DialogDescription>{action?.message}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5">
          <Label htmlFor="decision-reason">Reason (required)</Label>
          <Textarea
            id="decision-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={decision === 'approve' ? 'e.g. Campaign confirmed across three channels' : 'e.g. Wrong link'}
          />
          <p className="text-xs text-muted-foreground">
            Acting as {personName(me.actor)} ({me.role}). The gateway checks the action type, the target, your role and
            your reason before anything runs.
          </p>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant={decision === 'approve' ? 'default' : 'destructive'}
            onClick={() => m.mutate()}
            disabled={m.isPending || !reason.trim()}
          >
            {decision === 'approve' ? 'Approve' : 'Reject'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function LinkRow({ cid, link }: { cid: string; link: CampaignLink }) {
  const qc = useQueryClient()
  const { me } = useIdentity()
  const m = useMutation({
    mutationFn: (status: 'confirmed' | 'rejected') => api.decideLink(cid, link.a, link.b, { actor: me.actor, role: me.role, status }),
    onSuccess: (_, status) => {
      qc.invalidateQueries({ queryKey: ['campaign'] })
      qc.invalidateQueries({ queryKey: ['campaigns'] })
      toast(status === 'confirmed' ? 'Link confirmed' : 'Link rejected: it will not be suggested again')
    },
    onError: (e) => toast.error(e.message),
  })
  return (
    <li className="flex flex-wrap items-center gap-2 rounded-md border p-2 text-sm">
      <Link2 className="size-4 text-muted-foreground" />
      <span className="font-mono text-xs">
        {link.a} ↔ {link.b}
      </span>
      <Badge variant={link.kind === 'indicator' ? 'secondary' : 'outline'} className="font-normal">
        {link.kind === 'indicator' ? 'shared indicator' : `story ${Math.round(link.score * 100)}%`}
      </Badge>
      <Badge variant={link.status === 'suggested' ? 'outline' : 'secondary'} className="font-normal capitalize">
        {link.status}
      </Badge>
      <span className="min-w-0 basis-full truncate text-muted-foreground" title={link.basis}>
        {link.basis}
      </span>
      {link.status === 'suggested' && (
        <span className="flex basis-full gap-2">
          <Button size="sm" variant="outline" onClick={() => m.mutate('confirmed')} disabled={m.isPending}>
            <Check /> Confirm
          </Button>
          <Button size="sm" variant="ghost" onClick={() => m.mutate('rejected')} disabled={m.isPending}>
            <X /> Reject
          </Button>
        </span>
      )}
    </li>
  )
}

export default function CampaignDetailPage() {
  const { id = '' } = useParams()
  const { me } = useIdentity()
  const { data, isLoading } = useQuery({ queryKey: ['campaign', id], queryFn: () => api.campaign(id) })
  const [pending, setPending] = useState<{ action: ProposedAction; decision: 'approve' | 'reject' } | null>(null)
  const bulk = useMutation({
    mutationFn: () =>
      api.bulkApprove({
        actor: me.actor,
        role: me.role,
        action_ids: data?.actions.filter((a) => a.status === 'proposed').map((a) => a.id) ?? [],
      }),
    onError: (e) => toast.error('Refused by design', { description: e.message }),
  })

  if (isLoading) return <Skeleton className="h-96 w-full" />
  if (!data) return <p className="text-muted-foreground">Campaign {id} not found (it may have been split).</p>
  const { campaign: c, reports, actions } = data
  const minutes = c.linked_at ? Math.round((+new Date(c.linked_at) - +new Date(c.first_seen)) / 60000) : null
  const unconfirmed = c.links.filter((l) => l.status === 'suggested').length

  return (
    <>
      <Button variant="ghost" size="sm" className="w-fit" asChild>
        <Link to="/campaigns">
          <ArrowLeft /> Campaigns
        </Link>
      </Button>
      <PageHeader
        title={c.name}
        description={`${c.id} · ${c.risk_reason}`}
        actions={<RiskBadge risk={c.risk} className="h-7 px-3 text-sm" />}
      />
      {minutes != null && (
        <Alert>
          <CheckCheck />
          <AlertTitle>Seen across channels {minutes} minutes after the first report</AlertTitle>
          <AlertDescription>
            First report at {fmtTime(c.first_seen)}; second channel joined at {fmtTime(c.linked_at!)}.
          </AlertDescription>
        </Alert>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Timeline</CardTitle>
              <CardDescription>Every linked report, in the order it arrived.</CardDescription>
            </CardHeader>
            <CardContent>
              <ol className="relative ml-2 flex flex-col gap-4 border-l pl-5">
                {reports.map((r) => (
                  <li key={r.id} className="relative">
                    <span className="absolute top-1 -left-[27px] flex size-3 items-center justify-center rounded-full border bg-background" />
                    <Link to={`/reports/${r.id}`} className="group grid gap-1 rounded-md">
                      <span className="flex flex-wrap items-center gap-2 text-sm">
                        <span className="font-mono text-xs text-muted-foreground tabular-nums">{fmtTime(r.received_at)}</span>
                        <ChannelIcon channel={r.channel as Channel} />
                        <span className="font-medium group-hover:underline">{r.subject}</span>
                        <RiskBadge risk={r.risk} />
                        <StatusBadge status={r.status} />
                      </span>
                      {r.summary && <span className="text-sm text-muted-foreground">{r.summary}</span>}
                    </Link>
                  </li>
                ))}
              </ol>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Why these are linked</CardTitle>
              <CardDescription>
                Shared indicators link automatically. Similar stories are suggestions an analyst confirms or rejects.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="flex flex-col gap-2">
                {c.links.map((l) => (
                  <LinkRow key={`${l.a}-${l.b}`} cid={c.id} link={l} />
                ))}
              </ul>
            </CardContent>
          </Card>
        </div>

        <Card className="h-fit">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Lock className="size-4" /> Drafted response
            </CardTitle>
            <CardDescription>
              Nothing runs until a named analyst approves each action with a reason. All systems are simulated.
            </CardDescription>
            <CardAction>
              <Button variant="outline" size="sm" onClick={() => bulk.mutate()} disabled={bulk.isPending}>
                Approve all
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {unconfirmed > 0 && (
              <p className="rounded-md bg-risk-medium/10 p-2 text-xs text-risk-medium">
                {unconfirmed} story link(s) are still unconfirmed. Check them before approving.
              </p>
            )}
            {actions.map((a) => (
              <div key={a.id} className="grid gap-2 rounded-lg border p-3">
                <div className="flex items-center gap-2">
                  <span className="font-medium">{ACTION_LABEL[a.kind] ?? a.kind}</span>
                  <Badge
                    variant={a.status === 'executed' ? 'default' : a.status === 'proposed' ? 'outline' : 'secondary'}
                    className="ml-auto font-normal capitalize"
                  >
                    {a.status === 'executed' ? 'done (simulated)' : a.status}
                  </Badge>
                </div>
                <p className="text-sm text-muted-foreground">{a.message}</p>
                <p className="text-xs text-muted-foreground">Why: {a.rationale}</p>
                {a.decided_by && (
                  <p className="text-xs">
                    {a.status === 'rejected' ? 'Rejected' : 'Approved'} by {personName(a.decided_by)}: “{a.decision_reason}”
                  </p>
                )}
                {a.status === 'proposed' && (
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => setPending({ action: a, decision: 'approve' })}>
                      <Check /> Approve
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setPending({ action: a, decision: 'reject' })}>
                      <Ban /> Reject
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </CardContent>
          <CardFooter className="text-xs text-muted-foreground">
            Never drafted, never allowed: password or MFA resets, account changes, payments.
          </CardFooter>
        </Card>
      </div>
      <DecisionDialog
        action={pending?.action ?? null}
        decision={pending?.decision ?? 'approve'}
        onClose={() => setPending(null)}
      />
    </>
  )
}
