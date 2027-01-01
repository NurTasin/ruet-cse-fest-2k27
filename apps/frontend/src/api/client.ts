const API_BASE = (process.env.NEXT_PUBLIC_API_BASE ?? '').replace(/\/+$/, '');
const DEFAULT_TIMEOUT_MS = 12_000;

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

export interface ApiFetchOptions extends RequestInit {
  timeoutMs?: number;
  skipAuthRedirect?: boolean;
}

export async function apiFetch<T>(path: string, init: ApiFetchOptions = {}): Promise<T> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, skipAuthRedirect = false, ...rest } = init;
  const headers: Record<string, string> = {
    ...(rest.headers as Record<string, string> | undefined),
  };
  if (rest.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs);

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...rest,
      credentials: 'include',
      headers,
      signal: rest.signal ?? controller.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiError(408, 'TIMEOUT', 'Request timed out');
    }
    throw new ApiError(0, 'NETWORK_ERROR', 'Backend unreachable');
  } finally {
    window.clearTimeout(timeout);
  }

  const text = await res.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      data = { message: text };
    }
  }

  if (!res.ok) {
    if (res.status === 401 && !skipAuthRedirect && unauthorizedHandler) {
      unauthorizedHandler();
    }
    throw new ApiError(
      res.status,
      String(data.error ?? `HTTP_${res.status}`),
      String(data.message ?? `HTTP ${res.status}`),
    );
  }
  return data as T;
}

export interface PortalUser {
  id: number;
  email: string;
  role: 'ADMIN' | 'BANK';
  bank_id: string | null;
}

export interface HealthResponse {
  status: string;
  worker_alive: boolean;
  in_flight: number;
  active_runs: string[];
  llm_configured: boolean;
  indexed_documents: number;
  event_counts: Record<string, number>;
}

export interface RunSummary {
  run_id: string;
  city_url?: string | null;
  banks_json?: string;
  seconds_per_minute?: number | null;
  started_at?: string | null;
  ends_at?: string | null;
  ended_at?: string | null;
  status: string;
  last_event_n?: number;
}

export interface BankSummary {
  bank_id: string;
  name: string;
  connected: boolean;
  approved: boolean;
  suspended: boolean;
  activity_count: number;
  users: Array<{
    id: number;
    email: string;
    approved_at: string | null;
    suspended: number;
    created_at: string;
  }>;
  freeze_stats: { total: number; active: number; rejected: number };
}

export interface AdminCaseRow {
  id: string;
  run_id: string;
  case_id: string;
  status: string;
  outcome: string | null;
  urgency: string;
  banks_json: string;
  victim_accounts_json?: string;
  suspect_accounts_json?: string;
  linked_case_ids_json?: string;
  uncertainty_notes: string | null;
  cross_bank_reason?: string | null;
  llm_cost: number;
  opened_at: string;
  closed_at: string | null;
}

export interface AdminFreezeRow {
  id: number;
  run_id: string;
  case_id: string;
  freeze_id: string | null;
  bank: string;
  account_id: string;
  amount: number;
  basis: string | null;
  kind: string | null;
  status: string;
  reject_reason: string | null;
  created_at: string;
  resolved_at?: string | null;
  renewed?: number;
}

export interface AdminStepRow {
  id: number;
  run_id: string;
  case_id: string;
  seq: number;
  city_ts: string | null;
  real_ts: string;
  kind: string;
  tool: string | null;
  result: string | null;
  reasoning: string | null;
  uncertainty: string | null;
  llm_cost: number;
}

export interface AdminEventRow {
  id: number;
  run_id: string;
  n: number;
  kind: string;
  status: string;
  ignore_reason: string | null;
  attempts: number;
  received_at: string;
}

export interface AdminActivityResponse {
  cases: AdminCaseRow[];
  freezes: AdminFreezeRow[];
  steps: AdminStepRow[];
  events: AdminEventRow[];
}

export interface AdminCostsResponse {
  total_llm_cost: number;
  caseless_reply_cost?: number;
  case_count: number;
  cases: Array<{
    run_id: string;
    case_id: string;
    status: string;
    outcome: string | null;
    urgency: string;
    banks: string[];
    llm_cost: number;
    opened_at: string;
  }>;
}

export interface AdminCaseDetailResponse {
  case: AdminCaseRow & {
    banks: string[];
    victim_accounts: string[];
    suspect_accounts: string[];
    linked_case_ids: string[];
  };
  steps: CaseStepItem[];
  freezes: AdminFreezeRow[];
  evidence: Array<{
    evidence_id: string;
    kind: string;
    summary: string | null;
    source_message_id?: string | null;
  }>;
  corrections: Array<{
    id: number;
    bank_id: string;
    officer: string;
    marked_wrong: number;
    why: string;
    at: string;
  }>;
  messages: Array<{
    message_id: string;
    bank: string;
    customer_id: string;
    customer_name: string | null;
    transfer_ref: string | null;
    text: string;
    city_ts: string | null;
  }>;
}

export interface BankCaseListItem {
  id: string;
  run_id: string;
  case_id: string;
  status: string;
  outcome: string | null;
  urgency: string;
  uncertainty_notes: string | null;
  llm_cost: number;
  opened_at: string;
  closed_at: string | null;
  is_cross_bank: boolean;
  cross_bank_reason: string | null;
  own_victim_accounts: string[];
  own_suspect_accounts: string[];
  other_banks: string[];
  own_freezes_count: number;
  linked_case_ids: string[];
}

export interface MoneyMapData {
  nodes: Array<{
    id: string;
    bank: string;
    role: 'VICTIM' | 'SUSPECT' | 'CASH' | 'INTERMEDIATE';
    frozenAmount: number;
    ownBank: boolean;
  }>;
  edges: Array<{
    ref: string;
    from: string;
    to: string;
    amount: number;
    at: string;
    crossBank: boolean;
  }>;
}

export interface CaseStepItem {
  seq: number;
  city_ts: string | null;
  real_ts: string;
  kind: string;
  tool: string | null;
  result: string | null;
  document_ids: string[];
  evidence_ids: string[];
  reasoning: string | null;
  uncertainty: string | null;
  llm_cost: number;
}

export interface CaseDetailResponse {
  case: {
    id: string;
    run_id: string;
    case_id: string;
    status: string;
    outcome: string | null;
    urgency: string;
    uncertainty_notes: string | null;
    llm_cost: number;
    opened_at: string;
    closed_at: string | null;
    is_cross_bank: boolean;
    cross_bank_reason: string | null;
    own_victim_accounts: string[];
    own_suspect_accounts: string[];
    connected_banks_summary: Array<{
      bank: string;
      amount: number;
      status: string;
      kind: string | null;
    }>;
    linked_case_ids: string[];
    accessible_linked_case_ids?: string[];
  };
  steps: CaseStepItem[];
  freezes: AdminFreezeRow[];
  evidence: Array<{ evidence_id: string; kind: string; summary: string | null }>;
  corrections: Array<{ id: number; officer: string; marked_wrong: number; why: string; at: string }>;
  money_map: MoneyMapData;
}

export interface BankNotice {
  id: number;
  bank: string;
  body: string;
  updated_at: string;
  active: number;
}

export interface BankDocument {
  doc_id: string;
  issuer: string;
  title: string;
  issued: string | null;
  effective: string | null;
  replaces: string | null;
  withdrawn_at: string | null;
  superseded: boolean;
  format: string;
  topic: string | null;
  freeze_requirements: Record<string, unknown>;
  evidence_required: string[];
  body_text: string | null;
  file_url: string | null;
}
