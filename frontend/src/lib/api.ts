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

export interface LiveLine {
  seq: number
  text: string
  source: 'speech' | 'typed'
  at: string
  stt_ms: number | null
}
export interface LiveCall {
  id: string
  agent: string
  caller_number: string
  claimed: { id: string; name: string; dept: string } | null
  sim_time: string
  started_at: string
  lines: LiveLine[]
  hits: RuleHit[]
  risk: RiskLabel
  alert: (HelpdeskAlert & LiveAlertTiming) | null
  outcome: 'refused' | 'escalated' | 'completed' | null
  ended_at: string | null
}
export interface LiveAlertTiming {
  call_id?: string
  line_seq?: number
  stt_ms?: number | null
  check_ms?: number
  client_chunk_end?: number | null
  seconds_into_call?: number
  evidence?: string[]
}
export interface LineResult {
  line: LiveLine | null
  hits?: RuleHit[]
  risk?: RiskLabel
  alert?: (HelpdeskAlert & LiveAlertTiming) | null
}

export interface Kpis {
  reports: { total: number; by_channel: Record<string, number>; by_status: Record<string, number> }
  campaigns: {
    total: number
    critical: number
    cross_channel: number
    rows: {
      id: string
      name: string
      risk: RiskLabel
      reports: number
      channels: Channel[]
      minutes_to_campaign: number | null
      minutes_to_cross_channel: number | null
    }[]
  }
  helpdesk: {
    alerts: number
    live_calls: number
    live_calls_warned: number
    live_calls_refused: number
    latest_live_alert: {
      call_id: string
      stt_ms: number | null
      check_ms: number
      seconds_into_call: number
      matched_on: string
    } | null
  }
  humans: {
    actions_approved: number
    actions_rejected: number
    unsafe_requests_refused: number
    risk_overrides: number
    links_confirmed: number
    links_rejected: number
  }
  safety: { injection_blocked: string[] }
  audit: { ok: boolean; entries: number }
  estimates: {
    analyst_minutes_saved: number
    assumptions: Record<string, { value: number; label: string; basis: string }>
  }
}

export interface Region {
  id: string
  name: string
  flag: string
  status: string
  intake: { mode: string; text: string }
  transcription_notice: string
  retention_days: number
  data_region: string
  monitoring_scope: string
  before_go_live: string[]
  laws: { name: string; design: string }[]
  ai_act: string
  incident_reporting: string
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
  setProvider: (body: ActorBody & { provider: 'ollama' | 'anthropic' | 'gemini' | 'off' | 'recorded' }) =>
    request<{ provider: string }>('/api/settings/provider', { method: 'PUT', body: JSON.stringify(body) }),
  alerts: () => request<HelpdeskAlert[]>('/api/helpdesk/alerts'),
  broadcasts: () => request<{ action_id: string; message: string; by: string; at: string }[]>('/api/helpdesk/broadcasts'),
  scenarios: () => request<Record<string, Scenario>>('/api/scenarios'),
  startReplay: (scenario: string, speed: number, manual = false) =>
    post<Record<string, unknown>>('/api/replay', { scenario, speed, reset: true, manual }),
  replayNext: () => post<Record<string, unknown>>('/api/replay/next'),
  reportSource: (id: string) => request<Record<string, unknown>>(`/api/reports/${encodeURIComponent(id)}/source`),
  stopReplay: () => post<Record<string, unknown>>('/api/replay/stop'),
  inject: (id: string) => post<{ id: string; at: string }>('/api/replay/inject', { id }),
  reset: () => post<{ ok: boolean }>('/api/reset'),
  architecture: () => request<ArchGraph>('/api/architecture'),
  evalRuns: () => request<EvalSummary[]>('/api/eval'),
  evalRun: (tag: string) => request<EvalResult>(`/api/eval/${encodeURIComponent(tag)}`),
  audit: () => request<AuditEntry[]>('/api/audit'),
  verifyAudit: () => request<ChainCheck>('/api/audit/verify'),
  processLog: () => request<{ markdown: string }>('/api/docs/process-log'),
  kpis: () => request<Kpis>('/api/kpis'),
  compliance: () => request<{ note: string; active: string; regions: Region[] }>('/api/compliance'),
  setRegion: (body: ActorBody & { region: string }) =>
    request<{ region: string }>('/api/compliance/active', { method: 'PUT', body: JSON.stringify(body) }),
  sttStatus: () => request<{ installed: boolean; loaded: boolean; model: string }>('/api/stt'),
  sttWarmup: () => post<{ seconds: number; model: string }>('/api/stt/warmup'),
  currentCall: () => request<LiveCall | null>('/api/calls/current'),
  startCall: (body: { agent?: string; caller_number?: string; claimed_name?: string }) =>
    post<LiveCall>('/api/calls', body),
  callText: (id: string, text: string) => post<LineResult>(`/api/calls/${encodeURIComponent(id)}/text`, { text }),
  callAudio: async (id: string, pcm: Int16Array, sampleRate: number, chunkEnd: number): Promise<LineResult> => {
    const res = await fetch(`/api/calls/${encodeURIComponent(id)}/audio`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'x-sample-rate': String(sampleRate),
        'x-chunk-end': String(chunkEnd),
      },
      body: new Blob([pcm.slice().buffer as ArrayBuffer]),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({ detail: res.statusText }))
      throw new ApiError(res.status, typeof body.detail === 'string' ? body.detail : res.statusText)
    }
    return res.json() as Promise<LineResult>
  },
  endCall: (id: string, outcome: 'refused' | 'escalated' | 'completed') =>
    post<LiveCall>(`/api/calls/${encodeURIComponent(id)}/end`, { outcome }),
}
