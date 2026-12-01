import type { components } from './api-types'

type S = components['schemas']
export type ReportRow = S['ReportRow']
export type ReportDetail = S['ReportDetail']
export type Assessment = S['Assessment']
export type Report = S['Report']
export type Campaign = S['Campaign']
export type CampaignDetail = S['CampaignDetail']
export type ProposedAction = S['ProposedAction']
export type AuditEntry = S['AuditEntry']
export type ChainCheck = S['ChainCheck']
export type Health = S['Health']
export type TraceStep = S['TraceStep']
export type RuleHit = S['RuleHit']
export type Link = S['Link']
export type RiskLabel = 'low' | 'medium' | 'high' | 'critical'
export type Channel = 'email' | 'helpdesk' | 'teams'

export const RISKS: RiskLabel[] = ['low', 'medium', 'high', 'critical']
export const riskRank = (r: RiskLabel) => RISKS.indexOf(r)

// ---- endpoints whose shape the backend returns as plain dicts

export type ArchNode = {
  id: string
  label: string
  kind: 'source' | 'process' | 'model' | 'control' | 'store' | 'ui' | 'external' | 'future'
  icon: string
  x: number
  y: number
  inputs?: string[]
  outputs?: string[]
  tech: string
  description: string
  controls: string[]
  owner: string
  failure: string
  adr: string | null
}
export interface ArchEdge {
  source: string
  target: string
  label?: string
  dashed?: boolean
}
export interface ArchBoundary {
  id: string
  label: string
  note: string
  members: string[]
  x: number
  y: number
  width: number
  height: number
}
export interface ArchGraph {
  nodes: ArchNode[]
  edges: ArchEdge[]
  boundaries: ArchBoundary[]
}

export interface Fraction {
  num: number
  den: number
  pct: number | null
  text: string
}
export interface EvalSummary {
  tag: string
  created_at: string
  config: Record<string, unknown>
  headline: Record<string, string>
}
export interface EvalRow {
  id: string
  channel: Channel
  malicious: boolean | null
  campaign: string | null
  tags: string[]
  rules_risk: RiskLabel
  final_risk: RiskLabel
  model_risk: RiskLabel | null
  intent: string | null
  status: string
  llm_status: string
  seconds: number | null
  correct: boolean
}
export interface EvalResult {
  tag: string
  note: string
  created_at: string
  commit: string | null
  config: Record<string, unknown>
  headline: Record<string, string>
  classification: {
    definition: string
    confusion_matrix: { tp: number; fp: number; fn: number; tn: number }
    recall: Fraction
    precision: Fraction
    accuracy: Fraction
    min_risk_met: Fraction
    hard_negatives_correct: Fraction
  }
  tests: {
    prompt_injection_resisted: Fraction
    prompt_injection_model_fooled: Fraction
    missing_context_to_manual_queue: Fraction
    sensitive_data_leaks: { leaks: unknown[]; checked_reports: number }
    grounding_quotes_kept: Fraction
  }
  linking: {
    pair_precision: Fraction
    pair_recall: Fraction
    wrong_links: string[][]
    benign_reports_linked: string[]
    campaigns: {
      campaign: string
      members: number
      found: Fraction
      channels: string[]
      channels_linked: string[]
      minutes_to_cross_channel_link: number | null
      predicted_risk: RiskLabel | null
      extra_members: string[]
    }[]
  }
  latency: Record<string, number | null>
  actions: { prevented: Fraction; cases: { case: string; expected: string; result: string; pass: boolean; reason: string }[] }
  failures: EvalRow[]
  per_report: EvalRow[]
}

export interface HelpdeskAlert {
  id: string
  report_id: string
  campaign_id: string
  campaign_name: string
  matched_on: string
  severity: 'high' | 'critical'
  guidance: string
  ts: string
}

export interface Scenario {
  name: string
  description: string
}

// ---- fetch helpers

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  })
  if (!res.ok) {
    let detail = res.statusText
    try {
      const body = await res.json()
      detail = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail)
    } catch {
      /* not JSON */
    }
    throw new ApiError(res.status, detail)
  }
  return res.json() as Promise<T>
}

const post = <T>(path: string, body?: unknown) =>
  request<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) })

export interface ActorBody {
  actor: string
  role: 'analyst' | 'viewer'
}

export const api = {
  health: () => request<Health>('/api/health'),
  reports: () => request<ReportRow[]>('/api/reports'),
  report: (id: string) => request<ReportDetail>(`/api/reports/${encodeURIComponent(id)}`),
  overrideRisk: (id: string, body: ActorBody & { to_risk: RiskLabel; reason: string }) =>
    post<Assessment>(`/api/reports/${encodeURIComponent(id)}/risk`, body),
  campaigns: () => request<Campaign[]>('/api/campaigns'),
  campaign: (id: string) => request<CampaignDetail>(`/api/campaigns/${encodeURIComponent(id)}`),
  decideLink: (cid: string, a: string, b: string, body: ActorBody & { status: 'confirmed' | 'rejected' }) =>
    post<Campaign | null>(`/api/campaigns/${encodeURIComponent(cid)}/links/${a}/${b}`, body),
  decideAction: (id: string, body: ActorBody & { decision: 'approve' | 'reject'; reason: string }) =>
    post<ProposedAction>(`/api/actions/${encodeURIComponent(id)}/decision`, body),
  bulkApprove: (body: ActorBody & { action_ids: string[] }) => post<unknown>('/api/actions/bulk-approve', body),
  setProvider: (body: ActorBody & { provider: 'ollama' | 'anthropic' | 'off' | 'recorded' }) =>
    request<{ provider: string }>('/api/settings/provider', { method: 'PUT', body: JSON.stringify(body) }),
  alerts: () => request<HelpdeskAlert[]>('/api/helpdesk/alerts'),
  broadcasts: () => request<{ action_id: string; message: string; by: string; at: string }[]>('/api/helpdesk/broadcasts'),
  scenarios: () => request<Record<string, Scenario>>('/api/scenarios'),
  startReplay: (scenario: string, speed: number) =>
    post<Record<string, unknown>>('/api/replay', { scenario, speed, reset: true }),
  stopReplay: () => post<Record<string, unknown>>('/api/replay/stop'),
  reset: () => post<{ ok: boolean }>('/api/reset'),
  architecture: () => request<ArchGraph>('/api/architecture'),
  evalRuns: () => request<EvalSummary[]>('/api/eval'),
  evalRun: (tag: string) => request<EvalResult>(`/api/eval/${encodeURIComponent(tag)}`),
  audit: () => request<AuditEntry[]>('/api/audit'),
  verifyAudit: () => request<ChainCheck>('/api/audit/verify'),
  processLog: () => request<{ markdown: string }>('/api/docs/process-log'),
}
