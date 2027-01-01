const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined)?.replace(/\/+$/, '') ?? '';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    ...(init.headers as Record<string, string> | undefined),
  };
  if (init.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    credentials: 'include',
    headers,
  });

  const text = await res.text();
  const data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  if (!res.ok) {
    throw new ApiError(
      res.status,
      String(data.error ?? `HTTP_${res.status}`),
      String(data.message ?? `Request failed (${res.status})`),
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
    connected_banks_summary: Array<{ bank: string; amount: number; status: string; kind: string | null }>;
    linked_case_ids: string[];
  };
  steps: Array<{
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
  }>;
  freezes: Array<{
    id: number;
    freeze_id: string | null;
    bank: string;
    account_id: string;
    amount: number;
    basis: string | null;
    kind: string | null;
    status: string;
    reject_reason: string | null;
    created_at: string;
  }>;
  evidence: Array<{ evidence_id: string; kind: string; summary: string | null }>;
  corrections: Array<{ id: number; officer: string; marked_wrong: number; why: string; at: string }>;
  money_map: MoneyMapData;
}
