'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  apiFetch,
  type AdminActivityResponse,
  type AdminCaseDetailResponse,
  type AdminCaseRow,
} from '@/api/client';
import {
  downloadCsvFile,
  downloadJsonFile,
  formatShortTime,
  formatTk,
  formatUsd,
  safeParseStringArray,
} from '@/lib/format';

function MaskedText({ text }: { text: string }) {
  const segments = text.split(/(\[REDACTED_PHONE\]|\[REDACTED_FOREIGN_BALANCE\])/g);
  if (segments.length === 1) return <>{text}</>;
  return (
    <>
      {segments.map((part, i) => {
        if (part === '[REDACTED_PHONE]') {
          return (
            <span
              key={i}
              className="mx-0.5 inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-200"
            >
              <AppIcon name="lock" className="h-2.5 w-2.5" />
              PII Masked
            </span>
          );
        }
        if (part === '[REDACTED_FOREIGN_BALANCE]') {
          return (
            <span
              key={i}
              className="mx-0.5 inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-800 ring-1 ring-amber-200"
            >
              <AppIcon name="shield" className="h-2.5 w-2.5" />
              Redacted Balance
            </span>
          );
        }
        return <span key={i}>{part}</span>;
      })}
    </>
  );
}
import { AppIcon } from '../ui/AppIcon';
import { BankAvatar, BankChip } from '../ui/BrandMark';
import { CopyButton } from '../ui/CopyButton';
import { StatusPill } from '../ui/StatusPill';

interface Props {
  activity: AdminActivityResponse;
  onlyFailures: boolean;
  onToggleFailures: (next: boolean) => void;
  searchQuery: string;
  onSearchChange: (val: string) => void;
  initialView?: FeedView;
}

export type FeedView = 'FREEZES' | 'CASES' | 'STEPS' | 'EVENTS';
type FreezeSort = 'NEWEST' | 'AMOUNT' | 'STATUS';
type CaseSort = 'NEWEST' | 'URGENCY' | 'COST';
type StepSort = 'NEWEST' | 'SEQ' | 'COST';
type EventSort = 'NEWEST' | 'RUN_N';

const URGENCY_RANK: Record<string, number> = {
  CRITICAL: 4,
  HIGH: 3,
  NORMAL: 2,
  LOW: 1,
};

const BANK_OPTIONS = ['BCB', 'DOEL', 'NEON', 'OHB', 'SKY'];

export function AdminActivity({
  activity,
  onlyFailures,
  onToggleFailures,
  searchQuery,
  onSearchChange,
  initialView = 'FREEZES',
}: Props) {
  const [view, setView] = useState<FeedView>(initialView);
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [selectedCase, setSelectedCase] = useState<AdminCaseRow | null>(null);
  const [caseDetail, setCaseDetail] = useState<AdminCaseDetailResponse | null>(null);
  const [caseDetailLoading, setCaseDetailLoading] = useState(false);
  const searchRef = useRef<HTMLInputElement | null>(null);

  const [bankFilter, setBankFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [eventKindFilter, setEventKindFilter] = useState('ALL');
  const [freezeSort, setFreezeSort] = useState<FreezeSort>('NEWEST');
  const [caseSort, setCaseSort] = useState<CaseSort>('NEWEST');
  const [stepSort, setStepSort] = useState<StepSort>('NEWEST');
  const [eventSort, setEventSort] = useState<EventSort>('NEWEST');

  useEffect(() => {
    setView(initialView);
    setStatusFilter('ALL');
  }, [initialView]);

  useEffect(() => {
    if (!selectedCase) {
      setCaseDetail(null);
      return;
    }
    let cancelled = false;
    setCaseDetailLoading(true);
    apiFetch<AdminCaseDetailResponse>(`/api/admin/cases/${encodeURIComponent(selectedCase.id)}`, {
      skipAuthRedirect: true,
    })
      .then((res) => {
        if (!cancelled) setCaseDetail(res);
      })
      .catch(() => {
        if (!cancelled) setCaseDetail(null);
      })
      .finally(() => {
        if (!cancelled) setCaseDetailLoading(false);
      });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedCase(null);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      cancelled = true;
      window.removeEventListener('keydown', onKey);
    };
  }, [selectedCase]);

  useEffect(() => {
    const onSlash = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing =
        target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.tagName === 'SELECT';
      if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onSlash);
    return () => window.removeEventListener('keydown', onSlash);
  }, []);

  const caseBanksMap = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const c of activity.cases) {
      map.set(`${c.run_id}:${c.case_id}`, safeParseStringArray(c.banks_json));
    }
    return map;
  }, [activity.cases]);

  const availableBanks = useMemo(() => {
    const set = new Set(BANK_OPTIONS);
    for (const f of activity.freezes) {
      if (f.bank) set.add(f.bank.toUpperCase());
    }
    return [...set];
  }, [activity.freezes]);

  const availableEventKinds = useMemo(() => {
    const set = new Set<string>();
    for (const e of activity.events) set.add(e.kind);
    return [...set].sort();
  }, [activity.events]);

  const q = searchQuery.trim().toLowerCase();
  const matchText = (parts: Array<string | number | null | undefined>) => {
    if (!q || q === 'failures') return true;
    return parts.some((p) => String(p ?? '').toLowerCase().includes(q));
  };

  const freezes = useMemo(() => {
    return activity.freezes
      .filter((f) => {
        if (bankFilter !== 'ALL' && f.bank.toUpperCase() !== bankFilter) return false;
        if (statusFilter !== 'ALL') {
          if (statusFilter === 'TEMPORARY' || statusFilter === 'PERMANENT') {
            if ((f.kind ?? '').toUpperCase() !== statusFilter) return false;
          } else if (f.status.toUpperCase() !== statusFilter) {
            return false;
          }
        }
        return matchText([
          f.run_id,
          f.case_id,
          f.freeze_id,
          f.bank,
          f.account_id,
          f.basis,
          f.kind,
          f.status,
          f.reject_reason,
        ]);
      })
      .sort((a, b) => {
        if (freezeSort === 'AMOUNT') return b.amount - a.amount;
        if (freezeSort === 'STATUS') return a.status.localeCompare(b.status);
        return b.id - a.id;
      });
  }, [activity.freezes, bankFilter, statusFilter, q, freezeSort]);

  const cases = useMemo(() => {
    return activity.cases
      .filter((c) => {
        const banks = safeParseStringArray(c.banks_json);
        const linked = safeParseStringArray(c.linked_case_ids_json);
        if (bankFilter !== 'ALL' && !banks.includes(bankFilter)) return false;
        if (q === 'cross' && banks.length <= 1) return false;
        if (q === 'unsure' && !c.uncertainty_notes) return false;
        if (statusFilter !== 'ALL') {
          if (statusFilter === 'URGENT' && c.urgency !== 'HIGH' && c.urgency !== 'CRITICAL') return false;
          else if (statusFilter === 'CROSS' && banks.length <= 1) return false;
          else if (statusFilter === 'UNSURE' && !c.uncertainty_notes) return false;
          else if (statusFilter === 'LINKED' && linked.length === 0) return false;
          else if (
            !['URGENT', 'CROSS', 'UNSURE', 'LINKED'].includes(statusFilter) &&
            c.status.toUpperCase() !== statusFilter &&
            (c.outcome ?? '').toUpperCase() !== statusFilter
          ) {
            return false;
          }
        }
        if (q === 'cross' || q === 'unsure') return true;
        return matchText([
          c.run_id,
          c.case_id,
          c.status,
          c.outcome,
          c.urgency,
          c.uncertainty_notes,
          banks.join(','),
        ]);
      })
      .sort((a, b) => {
        if (caseSort === 'URGENCY') return (URGENCY_RANK[b.urgency] ?? 0) - (URGENCY_RANK[a.urgency] ?? 0);
        if (caseSort === 'COST') return Number(b.llm_cost || 0) - Number(a.llm_cost || 0);
        return (b.opened_at ?? '').localeCompare(a.opened_at ?? '');
      });
  }, [activity.cases, bankFilter, statusFilter, q, caseSort]);

  const steps = useMemo(() => {
    return activity.steps
      .filter((s) => {
        if (bankFilter !== 'ALL') {
          const banks = caseBanksMap.get(`${s.run_id}:${s.case_id}`) ?? [];
          if (!banks.includes(bankFilter)) return false;
        }
        if (statusFilter !== 'ALL') {
          const k = s.kind.toUpperCase();
          const r = (s.result ?? '').toUpperCase();
          if (
            statusFilter === 'ERRORS' &&
            !['TOOL_ERROR', 'LLM_ERROR', 'ERROR_TIMEOUT', 'FREEZE_LAPSED'].includes(k) &&
            !['ERROR', 'REJECTED', 'BANK_TIMEOUT', 'LAPSED'].includes(r)
          ) {
            return false;
          }
          if (statusFilter === 'ACTIONS' && !k.includes('ACTION') && !k.includes('FREEZE')) return false;
          if (statusFilter === 'LLM' && !k.includes('LLM')) return false;
          if (statusFilter === 'LOOKUPS' && !k.includes('LOOKUP')) return false;
          if (statusFilter === 'RULES' && !k.includes('RULE') && !k.includes('DOCUMENT')) return false;
          if (statusFilter === 'UNSURE' && !s.uncertainty) return false;
        }
        return matchText([s.run_id, s.case_id, s.kind, s.tool, s.result, s.reasoning, s.uncertainty]);
      })
      .sort((a, b) => {
        if (stepSort === 'SEQ') return a.seq - b.seq;
        if (stepSort === 'COST') return Number(b.llm_cost || 0) - Number(a.llm_cost || 0);
        return b.id - a.id;
      });
  }, [activity.steps, bankFilter, caseBanksMap, statusFilter, q, stepSort]);

  const events = useMemo(() => {
    return activity.events
      .filter((e) => {
        if (statusFilter !== 'ALL' && e.status.toLowerCase() !== statusFilter.toLowerCase()) return false;
        if (eventKindFilter !== 'ALL' && e.kind !== eventKindFilter) return false;
        return matchText([e.run_id, e.n, e.kind, e.status, e.ignore_reason]);
      })
      .sort((a, b) => {
        if (eventSort === 'RUN_N') return a.run_id.localeCompare(b.run_id) || a.n - b.n;
        return b.id - a.id;
      });
  }, [activity.events, statusFilter, eventKindFilter, q, eventSort]);

  const hasActiveFilters =
    bankFilter !== 'ALL' ||
    statusFilter !== 'ALL' ||
    eventKindFilter !== 'ALL' ||
    onlyFailures ||
    searchQuery.trim().length > 0;

  const clearAllFilters = () => {
    setBankFilter('ALL');
    setStatusFilter('ALL');
    setEventKindFilter('ALL');
    onSearchChange('');
    if (onlyFailures) onToggleFailures(false);
  };

  const selectedCaseSteps = caseDetail
    ? caseDetail.steps.map((s, i) => ({
        id: i + 1,
        seq: s.seq,
        kind: s.kind,
        tool: s.tool,
        result: s.result,
        reasoning: s.reasoning,
        uncertainty: s.uncertainty,
        city_ts: s.city_ts,
        real_ts: s.real_ts,
        llm_cost: s.llm_cost,
      }))
    : selectedCase
      ? activity.steps
          .filter((s) => s.run_id === selectedCase.run_id && s.case_id === selectedCase.case_id)
          .sort((a, b) => a.seq - b.seq)
      : [];
  const selectedCaseFreezes = caseDetail
    ? caseDetail.freezes
    : selectedCase
      ? activity.freezes.filter(
          (f) => f.run_id === selectedCase.run_id && f.case_id === selectedCase.case_id,
        )
      : [];

  const handleExportCsv = () => {
    if (view === 'FREEZES') {
      downloadCsvFile(
        'admin-freezes.csv',
        ['run', 'case', 'freeze_id', 'bank', 'account', 'amount', 'basis', 'kind', 'status', 'reject_reason'],
        freezes.map((f) => [f.run_id, f.case_id, f.freeze_id, f.bank, f.account_id, f.amount, f.basis, f.kind, f.status, f.reject_reason]),
      );
    } else if (view === 'CASES') {
      downloadCsvFile(
        'admin-cases.csv',
        ['run', 'case', 'banks', 'status', 'outcome', 'urgency', 'llm_cost'],
        cases.map((c) => [c.run_id, c.case_id, safeParseStringArray(c.banks_json).join('|'), c.status, c.outcome, c.urgency, c.llm_cost]),
      );
    } else if (view === 'STEPS') {
      downloadCsvFile(
        'admin-steps.csv',
        ['run', 'case', 'seq', 'kind', 'tool', 'result', 'llm_cost', 'uncertainty'],
        steps.map((s) => [s.run_id, s.case_id, s.seq, s.kind, s.tool, s.result, s.llm_cost, s.uncertainty]),
      );
    } else {
      downloadCsvFile(
        'admin-events.csv',
        ['run', 'n', 'kind', 'status', 'attempts', 'received_at', 'ignore_reason'],
        events.map((e) => [e.run_id, e.n, e.kind, e.status, e.attempts, e.received_at, e.ignore_reason]),
      );
    }
  };

  return (
    <div className="bento-card p-6">
      {/* Row 1: Stream tabs + search + failures + CSV */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 rounded-full bg-slate-100 p-1">
          {([
            ['FREEZES', `Freezes (${freezes.length})`],
            ['CASES', `Cases (${cases.length})`],
            ['STEPS', `Steps (${steps.length})`],
            ['EVENTS', `Events (${events.length})`],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setView(key);
                setStatusFilter('ALL');
              }}
              className={`rounded-full px-3.5 py-1.5 text-[12px] font-medium transition-colors ${
                view === key ? 'bg-[#0F172A] text-white' : 'text-slate-700 hover:text-slate-950'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <AppIcon
              name="search"
              className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-500"
            />
            <input
              ref={searchRef}
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search ID, account... (/)"
              spellCheck={false}
              aria-label="Search activity"
              className="w-56 rounded-full border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-4 text-[12px] text-slate-900 placeholder:text-slate-500 focus:border-slate-900 focus:bg-white focus:outline-none"
            />
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-slate-200 bg-white px-3.5 py-1.5 text-[12px] font-medium text-slate-700 hover:bg-slate-50">
            <input
              type="checkbox"
              checked={onlyFailures}
              onChange={(e) => onToggleFailures(e.target.checked)}
              className="h-3.5 w-3.5 accent-[#EA580C]"
            />
            Failures only
          </label>
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-[12px] font-semibold text-slate-700 hover:bg-slate-50"
          >
            <AppIcon name="download" className="h-3.5 w-3.5" /> CSV
          </button>
        </div>
      </div>

      {/* Row 2: Contextual Bank, Status/Category, Kind, Sort & Clear controls */}
      <div className="mb-5 flex flex-wrap items-center gap-2 border-b border-slate-100 pb-4 text-[12px]">
        {view !== 'EVENTS' && (
          <label className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-slate-700">
            <AppIcon name="bank" className="h-3.5 w-3.5 text-slate-500" />
            <select
              value={bankFilter}
              onChange={(e) => setBankFilter(e.target.value)}
              aria-label="Filter by bank"
              className="bg-transparent font-semibold text-slate-950 focus:outline-none"
            >
              <option value="ALL">All banks</option>
              {availableBanks.map((b) => (
                <option key={b} value={b}>
                  {b === 'UNKNOWN' ? 'UNKNOWN (unmapped)' : b}
                </option>
              ))}
            </select>
          </label>
        )}

        <label className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-slate-700">
          <AppIcon name="shield" className="h-3.5 w-3.5 text-slate-500" />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter by status"
            className="bg-transparent font-semibold text-slate-950 focus:outline-none"
          >
            {view === 'FREEZES' && (
              <>
                <option value="ALL">All statuses</option>
                <option value="ACTIVE">Active</option>
                <option value="STARTING">Starting</option>
                <option value="UNDER_REVIEW">Under Review</option>
                <option value="RELEASED">Released</option>
                <option value="REJECTED">Rejected</option>
                <option value="LAPSED">Lapsed</option>
                <option value="TEMPORARY">Temporary</option>
                <option value="PERMANENT">Permanent</option>
              </>
            )}
            {view === 'CASES' && (
              <>
                <option value="ALL">All cases</option>
                <option value="OPEN">Open</option>
                <option value="GATHERING">Gathering</option>
                <option value="DECIDING">Deciding</option>
                <option value="ACTED">Acted</option>
                <option value="CLOSED">Closed</option>
                <option value="URGENT">Urgent</option>
                <option value="CROSS">Cross-bank</option>
                <option value="UNSURE">Unsure</option>
                <option value="LINKED">Linked</option>
              </>
            )}
            {view === 'STEPS' && (
              <>
                <option value="ALL">All steps</option>
                <option value="ERRORS">Errors / Timeouts</option>
                <option value="UNSURE">Has uncertainty</option>
                <option value="ACTIONS">Actions / Freezes</option>
                <option value="LLM">LLM reasoning</option>
                <option value="LOOKUPS">Lookups</option>
                <option value="RULES">Rules / Docs</option>
              </>
            )}
            {view === 'EVENTS' && (
              <>
                <option value="ALL">All statuses</option>
                <option value="done">Done</option>
                <option value="ignored">Ignored</option>
                <option value="new">Queued (new)</option>
                <option value="processing">Processing</option>
              </>
            )}
          </select>
        </label>

        {view === 'EVENTS' && (
          <label className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-slate-700">
            <AppIcon name="pulse" className="h-3.5 w-3.5 text-slate-500" />
            <select
              value={eventKindFilter}
              onChange={(e) => setEventKindFilter(e.target.value)}
              aria-label="Filter by event kind"
              className="bg-transparent font-semibold text-slate-950 focus:outline-none"
            >
              <option value="ALL">All kinds</option>
              {availableEventKinds.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </label>
        )}

        <label className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-slate-700">
          <AppIcon name="sort" className="h-3.5 w-3.5 text-slate-500" />
          {view === 'FREEZES' && (
            <select
              value={freezeSort}
              onChange={(e) => setFreezeSort(e.target.value as FreezeSort)}
              aria-label="Sort freezes"
              className="bg-transparent font-semibold text-slate-950 focus:outline-none"
            >
              <option value="NEWEST">Newest</option>
              <option value="AMOUNT">Amount</option>
              <option value="STATUS">Status</option>
            </select>
          )}
          {view === 'CASES' && (
            <select
              value={caseSort}
              onChange={(e) => setCaseSort(e.target.value as CaseSort)}
              aria-label="Sort cases"
              className="bg-transparent font-semibold text-slate-950 focus:outline-none"
            >
              <option value="NEWEST">Newest</option>
              <option value="URGENCY">Urgency</option>
              <option value="COST">Cost</option>
            </select>
          )}
          {view === 'STEPS' && (
            <select
              value={stepSort}
              onChange={(e) => setStepSort(e.target.value as StepSort)}
              aria-label="Sort steps"
              className="bg-transparent font-semibold text-slate-950 focus:outline-none"
            >
              <option value="NEWEST">Newest</option>
              <option value="SEQ">Seq asc</option>
              <option value="COST">Cost</option>
            </select>
          )}
          {view === 'EVENTS' && (
            <select
              value={eventSort}
              onChange={(e) => setEventSort(e.target.value as EventSort)}
              aria-label="Sort events"
              className="bg-transparent font-semibold text-slate-950 focus:outline-none"
            >
              <option value="NEWEST">Newest</option>
              <option value="RUN_N">Run #n</option>
            </select>
          )}
        </label>

        {hasActiveFilters && (
          <button
            type="button"
            onClick={clearAllFilters}
            className="inline-flex items-center gap-1 rounded-full border border-orange-200 bg-orange-50 px-3 py-1 font-semibold text-orange-800 hover:bg-orange-100"
          >
            <AppIcon name="close" className="h-3 w-3" /> Clear
          </button>
        )}
      </div>

      {view === 'FREEZES' && (
        <div className="divide-y divide-slate-100">
          {freezes.length === 0 ? (
            <p className="py-12 text-center text-[13px] text-slate-600">No matching freezes</p>
          ) : (
            freezes.map((f) => {
              const key = `f-${f.id}`;
              const open = expandedKey === key;
              const kindBadge =
                f.kind && f.kind.toUpperCase() !== f.status.toUpperCase() ? f.kind : null;
              return (
                <div key={key} className="py-3">
                  <button
                    type="button"
                    onClick={() => setExpandedKey(open ? null : key)}
                    className="flex w-full items-center justify-between gap-3 rounded-2xl px-2 py-1.5 text-left transition-colors hover:bg-slate-50"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <BankAvatar bankId={f.bank} size="sm" />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[13px] font-semibold text-slate-950 tabular-nums">
                            {f.account_id}
                          </span>
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-medium text-slate-700">
                            {f.run_id}/{f.case_id}
                          </span>
                          {f.reject_reason && (
                            <span className="rounded-full bg-orange-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-orange-800 ring-1 ring-orange-200">
                              {f.reject_reason}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-slate-600">
                          {formatShortTime(f.created_at)} · {f.basis ?? '—'}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-3">
                      {kindBadge && (
                        <span className="hidden rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[10px] font-semibold text-slate-700 sm:inline">
                          {kindBadge}
                        </span>
                      )}
                      {f.amount > 0 ? (
                        <span className="font-mono text-[13px] font-bold text-slate-950 tabular-nums">
                          {formatTk(f.amount)}
                        </span>
                      ) : (
                        <span className="font-mono text-[12px] text-slate-400">—</span>
                      )}
                      <StatusPill status={f.status} variant="solid" />
                      <AppIcon
                        name={open ? 'chevronUp' : 'chevronDown'}
                        className="h-4 w-4 text-slate-500"
                      />
                    </div>
                  </button>
                  {open && (
                    <div className="mt-2 flex flex-wrap items-center gap-4 rounded-2xl bg-slate-50 px-4 py-3 text-[12px] text-slate-800">
                      <span className="inline-flex items-center gap-1">
                        ID: <strong className="font-mono">{f.freeze_id ?? '—'}</strong>
                        {f.freeze_id && <CopyButton value={f.freeze_id} />}
                      </span>
                      <span>
                        Bank: <strong className="font-mono">{f.bank}</strong>
                      </span>
                      <span>
                        Renewed: <strong>{f.renewed ? 'Yes' : 'No'}</strong>
                      </span>
                      {f.reject_reason && (
                        <span className="font-semibold text-orange-800">{f.reject_reason}</span>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {view === 'CASES' && (
        <div className="divide-y divide-slate-100">
          {cases.length === 0 ? (
            <p className="py-12 text-center text-[13px] text-slate-600">No matching cases</p>
          ) : (
            cases.map((c) => {
              const banks = safeParseStringArray(c.banks_json);
              const linked = safeParseStringArray(c.linked_case_ids_json);
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedCase(c)}
                  className="flex w-full flex-wrap items-center justify-between gap-3 rounded-2xl px-2 py-3.5 text-left transition-colors hover:bg-slate-50"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <BankAvatar bankId={banks[0] ?? 'BCB'} size="sm" subBadge={banks.length > 1} />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[13px] font-semibold text-slate-950">
                          {c.run_id}/{c.case_id}
                        </span>
                        {banks.map((b) => (
                          <BankChip key={b} bankId={b} />
                        ))}
                        {linked.length > 0 && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-800">
                            <AppIcon name="link" className="h-3 w-3" /> {linked.length}
                          </span>
                        )}
                      </div>
                      {c.uncertainty_notes && (
                        <p className="mt-1 flex items-center gap-1 text-[11px] font-medium text-amber-900">
                          <AppIcon name="danger" className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                          <span className="line-clamp-1">{c.uncertainty_notes}</span>
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <span className="font-mono text-[12px] font-semibold text-slate-700 tabular-nums">
                      {formatUsd(Number(c.llm_cost || 0))}
                    </span>
                    <StatusPill status={c.urgency} />
                    <StatusPill status={c.outcome ?? c.status} variant={c.outcome ? 'solid' : 'soft'} />
                    <AppIcon name="chevronRight" className="h-4 w-4 text-slate-400" />
                  </div>
                </button>
              );
            })
          )}
        </div>
      )}

      {view === 'STEPS' && (
        <div className="max-h-[560px] space-y-2.5 overflow-y-auto pr-1 thin-scroll">
          {steps.length === 0 ? (
            <p className="py-12 text-center text-[13px] text-slate-600">No matching steps</p>
          ) : (
            steps.map((s) => (
              <div
                key={s.id}
                className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-4 text-[12px]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-white px-2 py-0.5 font-mono text-[11px] font-bold text-slate-950 shadow-xs tabular-nums">
                      {s.run_id}/{s.case_id}#{s.seq}
                    </span>
                    <span className="font-semibold text-slate-900">{s.kind}</span>
                    {s.tool && (
                      <span className="rounded-full bg-blue-100 px-2 py-0.5 font-mono text-[10px] font-semibold text-blue-800">
                        {s.tool}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-600">
                    <span title={s.city_ts ? `City: ${s.city_ts}` : `Real: ${s.real_ts}`}>
                      {formatShortTime(s.city_ts || s.real_ts)}
                    </span>
                    {s.city_ts && s.real_ts && formatShortTime(s.city_ts) !== formatShortTime(s.real_ts) && (
                      <span className="rounded bg-white px-1.5 py-0.5 text-[10px] text-slate-600 ring-1 ring-slate-200">
                        real {formatShortTime(s.real_ts)}
                      </span>
                    )}
                    {s.result && <StatusPill status={s.result} />}
                    {s.llm_cost > 0 && (
                      <span className="tabular-nums text-slate-700">{formatUsd(s.llm_cost)}</span>
                    )}
                  </div>
                </div>
                {s.reasoning && (
                  <p className="mt-2 leading-relaxed text-slate-800">
                    <MaskedText text={s.reasoning} />
                  </p>
                )}
                {s.uncertainty && (
                  <p className="mt-2 flex items-center gap-1.5 rounded-xl bg-amber-50 px-2.5 py-1.5 text-[11px] font-medium text-amber-900 ring-1 ring-amber-200">
                    <AppIcon name="danger" className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                    <MaskedText text={s.uncertainty} />
                  </p>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {view === 'EVENTS' && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2 text-[11px] font-semibold">
            {(['done', 'ignored', 'new', 'processing'] as const).map((st) => {
              const count = activity.events.filter((e) => e.status === st).length;
              return (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(statusFilter === st ? 'ALL' : st)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 transition-colors ${
                    statusFilter === st
                      ? 'border-[#0F172A] bg-[#0F172A] text-white'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-white'
                  }`}
                >
                  <span className="capitalize">{st}</span>
                  <span className="font-mono tabular-nums">{count}</span>
                </button>
              );
            })}
          </div>
          <div className="overflow-x-auto thin-scroll">
          <table className="w-full text-left text-[12px]">
            <thead className="border-b border-slate-200 text-[11px] font-semibold text-slate-600">
              <tr>
                <th className="py-2.5 pr-4">Run#n</th>
                <th className="py-2.5 pr-4">Kind</th>
                <th className="py-2.5 pr-4">Status</th>
                <th className="py-2.5 pr-4">Tries</th>
                <th className="py-2.5 pr-4">Time</th>
                <th className="py-2.5">Reason</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {events.map((e) => (
                <tr key={e.id} className="hover:bg-slate-50">
                  <td className="py-2.5 pr-4 font-mono font-semibold text-slate-950 tabular-nums">
                    {e.run_id}#{e.n}
                  </td>
                  <td className="py-2.5 pr-4 font-mono text-[11px] text-slate-800">{e.kind}</td>
                  <td className="py-2.5 pr-4">
                    <StatusPill status={e.status} />
                  </td>
                  <td className="py-2.5 pr-4 tabular-nums text-slate-700">{e.attempts}</td>
                  <td className="py-2.5 pr-4 font-mono text-[11px] text-slate-600">
                    {formatShortTime(e.received_at)}
                  </td>
                  <td className="py-2.5 font-medium text-orange-800">{e.ignore_reason ?? '—'}</td>
                </tr>
              ))}
              {events.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-600">
                    No matching events
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        </div>
      )}

      {selectedCase && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-950/35 backdrop-blur-[2px]"
          onClick={() => setSelectedCase(null)}
        >
          <div
            role="dialog"
            aria-label={`Inspect ${selectedCase.id}`}
            className="flex h-full w-full max-w-xl flex-col bg-white p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-start justify-between gap-3 border-b border-slate-200 pb-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[18px] font-bold text-slate-950">
                    {selectedCase.run_id}/{selectedCase.case_id}
                  </span>
                  <CopyButton value={selectedCase.id} label="case ID" />
                  <StatusPill status={selectedCase.outcome ?? selectedCase.status} variant="solid" />
                  <StatusPill status={selectedCase.urgency} />
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {safeParseStringArray(selectedCase.banks_json).map((b) => (
                    <BankChip key={b} bankId={b} />
                  ))}
                  <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-slate-800">
                    {formatUsd(Number(selectedCase.llm_cost || 0))}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    downloadJsonFile(`case-${selectedCase.run_id}-${selectedCase.case_id}.json`, {
                      exported_at: new Date().toISOString(),
                      case: caseDetail?.case ?? selectedCase,
                      freezes: selectedCaseFreezes,
                      steps: selectedCaseSteps,
                      evidence: caseDetail?.evidence ?? [],
                      corrections: caseDetail?.corrections ?? [],
                      messages: caseDetail?.messages ?? [],
                    })
                  }
                  className="inline-flex h-8 items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-3 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                >
                  <AppIcon name="download" className="h-3.5 w-3.5" /> JSON
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedCase(null)}
                  aria-label="Close"
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 text-slate-700 hover:bg-slate-200"
                >
                  <AppIcon name="close" className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto thin-scroll">
              {selectedCase.uncertainty_notes && (
                <div className="rounded-2xl border border-amber-300 bg-amber-50 p-3 text-[12px] font-medium text-amber-950">
                  <MaskedText text={selectedCase.uncertainty_notes} />
                </div>
              )}

              <div>
                <h4 className="mb-2 text-[12px] font-bold uppercase tracking-wide text-slate-600">
                  Freezes ({selectedCaseFreezes.length})
                </h4>
                {selectedCaseFreezes.length === 0 ? (
                  <p className="text-[12px] text-slate-500">None</p>
                ) : (
                  <div className="space-y-2">
                    {selectedCaseFreezes.map((f) => (
                      <div key={f.id} className="flex items-center justify-between rounded-2xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[12px]">
                        <div>
                          <div className="font-mono font-semibold text-slate-950">
                            {f.bank} · {f.account_id}
                          </div>
                          <div className="font-mono text-[11px] text-slate-600">
                            {f.basis ?? '—'} {f.reject_reason ? `· ${f.reject_reason}` : ''}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-slate-950 tabular-nums">
                            {f.amount > 0 ? formatTk(f.amount) : '—'}
                          </span>
                          <StatusPill status={f.status} variant="solid" />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <h4 className="mb-2 text-[12px] font-bold uppercase tracking-wide text-slate-600">
                  Steps ({selectedCaseSteps.length}){caseDetailLoading ? ' · Loading full trace...' : ''}
                </h4>
                {selectedCaseSteps.length === 0 ? (
                  <p className="text-[12px] text-slate-500">None in current activity window</p>
                ) : (
                  <div className="space-y-2">
                    {selectedCaseSteps.map((s) => (
                      <div key={s.id} className="rounded-2xl border border-slate-200 bg-slate-50 p-3 text-[12px]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-950">
                            #{s.seq} {s.kind} {s.tool ? `(${s.tool})` : ''}
                          </span>
                          {s.result && <StatusPill status={s.result} />}
                        </div>
                        {s.reasoning && (
                          <p className="mt-1.5 leading-snug text-slate-800">
                            <MaskedText text={s.reasoning} />
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {caseDetail && caseDetail.evidence.length > 0 && (
                <div>
                  <h4 className="mb-2 text-[12px] font-bold uppercase tracking-wide text-slate-600">
                    Evidence ({caseDetail.evidence.length})
                  </h4>
                  <div className="space-y-1.5">
                    {caseDetail.evidence.map((ev) => (
                      <div key={ev.evidence_id} className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-semibold text-slate-950">{ev.evidence_id}</span>
                          <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-600">{ev.kind}</span>
                        </div>
                        {ev.summary && <p className="mt-1 text-slate-700"><MaskedText text={ev.summary} /></p>}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {caseDetail && caseDetail.corrections.length > 0 && (
                <div>
                  <h4 className="mb-2 text-[12px] font-bold uppercase tracking-wide text-slate-600">
                    Corrections ({caseDetail.corrections.length})
                  </h4>
                  <div className="space-y-1.5">
                    {caseDetail.corrections.map((corr) => (
                      <div key={corr.id} className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px]">
                        <div className="flex items-center justify-between text-amber-900">
                          <span className="font-semibold">{corr.bank_id} · {corr.officer}</span>
                          <span className="font-mono">{corr.marked_wrong ? 'WRONG' : 'NOTE'}</span>
                        </div>
                        <p className="mt-1 text-slate-800"><MaskedText text={corr.why} /></p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {caseDetail && caseDetail.messages.length > 0 && (
                <div>
                  <h4 className="mb-2 text-[12px] font-bold uppercase tracking-wide text-slate-600">
                    Messages ({caseDetail.messages.length})
                  </h4>
                  <div className="space-y-1.5">
                    {caseDetail.messages.map((m) => (
                      <div key={m.message_id} className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-[11px]">
                        <div className="flex items-center justify-between gap-2 text-slate-600">
                          <span className="font-mono font-semibold text-slate-900">{m.message_id} · {m.bank}</span>
                          <span className="font-mono">{formatShortTime(m.city_ts)}</span>
                        </div>
                        <p className="mt-1 text-slate-800"><MaskedText text={m.text} /></p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
