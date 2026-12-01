import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'

import { ChannelBadge, PageHeader, RiskBadge, fmtTime } from '@/components/bits'
import { Badge } from '@/components/ui/badge'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { api, type Channel } from '@/lib/api'

export default function CampaignsPage() {
  const { data, isLoading } = useQuery({ queryKey: ['campaigns'], queryFn: api.campaigns })
  return (
    <>
      <PageHeader
        title="Campaigns"
        description="Reports linked by a shared indicator (automatic) or a similar story (suggested, needs an analyst)."
      />
      {isLoading && <Skeleton className="h-40 w-full" />}
      {!isLoading && !data?.length && (
        <Empty className="border border-dashed py-16">
          <EmptyHeader>
            <EmptyTitle>No campaigns yet</EmptyTitle>
            <EmptyDescription>Campaigns appear when two or more reports are linked.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        {data?.map((c) => {
          const suggested = c.links.filter((l) => l.status === 'suggested').length
          const minutes = c.linked_at ? Math.round((+new Date(c.linked_at) - +new Date(c.first_seen)) / 60000) : null
          return (
            <Link
              key={c.id}
              to={`/campaigns/${c.id}`}
              className="rounded-xl focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <Card className="h-full transition-colors hover:bg-muted/40">
                <CardHeader>
                  <CardTitle>{c.name}</CardTitle>
                  <CardDescription>{c.risk_reason}</CardDescription>
                  <CardAction>
                    <RiskBadge risk={c.risk} />
                  </CardAction>
                </CardHeader>
                <CardContent className="flex flex-col gap-3 text-sm">
                  <div className="flex flex-wrap gap-1.5">
                    {c.channels.map((ch) => (
                      <ChannelBadge key={ch} channel={ch as Channel} />
                    ))}
                    {c.status !== 'active' && <Badge variant="outline">{c.status}</Badge>}
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
                    <span>{c.report_ids.length} reports</span>
                    <span>first seen {fmtTime(c.first_seen)}</span>
                    {minutes != null && <span>linked across channels in {minutes} min</span>}
                    {suggested > 0 && <span className="text-risk-medium">{suggested} link(s) to confirm</span>}
                  </div>
                </CardContent>
              </Card>
            </Link>
          )
        })}
      </div>
    </>
  )
}
