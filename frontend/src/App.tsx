import { lazy, Suspense } from 'react'
import { Route, Routes } from 'react-router'

import { Layout } from '@/components/layout'
import { Skeleton } from '@/components/ui/skeleton'
import AuditPage from '@/pages/audit'
import CampaignDetailPage from '@/pages/campaign-detail'
import CampaignsPage from '@/pages/campaigns'
import CommandPage from '@/pages/command'
import HelpdeskPage from '@/pages/helpdesk'
import NotFoundPage from '@/pages/not-found'
import OverviewPage from '@/pages/overview'
import ProcessLogPage from '@/pages/process-log'
import ReportDetailPage from '@/pages/report-detail'
import ReportsPage from '@/pages/reports'

// React Flow is the heaviest dependency: load it only when the page is opened
const ArchitecturePage = lazy(() => import('@/pages/architecture'))
const EvaluationPage = lazy(() => import('@/pages/evaluation'))

export default function App() {
  return (
    <Routes>
      {/* full-screen projector view: no sidebar */}
      <Route path="command" element={<CommandPage />} />
      <Route element={<Layout />}>
        <Route index element={<OverviewPage />} />
        <Route path="reports" element={<ReportsPage />} />
        <Route path="reports/:id" element={<ReportDetailPage />} />
        <Route path="campaigns" element={<CampaignsPage />} />
        <Route path="campaigns/:id" element={<CampaignDetailPage />} />
        <Route path="helpdesk" element={<HelpdeskPage />} />
        <Route
          path="architecture"
          element={
            <Suspense fallback={<Skeleton className="h-[70vh] w-full" />}>
              <ArchitecturePage />
            </Suspense>
          }
        />
        <Route
          path="evaluation"
          element={
            <Suspense fallback={<Skeleton className="h-96 w-full" />}>
              <EvaluationPage />
            </Suspense>
          }
        />
        <Route path="audit" element={<AuditPage />} />
        <Route path="process-log" element={<ProcessLogPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  )
}
