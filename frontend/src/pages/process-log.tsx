import { useQuery } from '@tanstack/react-query'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

import { PageHeader } from '@/components/bits'
import { Card, CardContent } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { api } from '@/lib/api'

export default function ProcessLogPage() {
  const { data, isLoading } = useQuery({ queryKey: ['process-log'], queryFn: api.processLog })
  return (
    <>
      <PageHeader
        title="Process log"
        description="How the team worked and where its thinking went. Entries are dated when written, never backdated."
      />
      <Card>
        <CardContent className="prose-log max-w-none">
          {isLoading ? <Skeleton className="h-64 w-full" /> : <Markdown remarkPlugins={[remarkGfm]}>{data?.markdown ?? ''}</Markdown>}
        </CardContent>
      </Card>
    </>
  )
}
