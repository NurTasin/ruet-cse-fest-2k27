'use client';

import { useEffect, useState } from 'react';
import type { AdminActivityResponse, AdminCaseRow } from '@/api/client';
import {
  downloadCsvFile,
  formatShortTime,
  formatTk,
  formatUsd,
  safeParseStringArray,
} from '@/lib/format';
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

  useEffect(() => {
    if (!selectedCase) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedCase(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedCase]);

  const q = searchQuery.trim().toLowerCase();
  const matchText = (parts: Array<string | number | null | undefined>) => {
    if (!q || q === 'failures') return true;
    return parts.some((p) => String(p ?? '').toLowerCase().includes(q));
  };

  const freezes = activity.freezes.filter((f) =>
    matchText([f.run_id, f.case_id, f.bank, f.account_id, f.basis, f.status, f.reject_reason]),
  );
  const cases = activity.cases.filter((c) => {
    const banks = safeParseStringArray(c.banks_json);
    if (q === 'cross') return banks.length > 1;
    if (q === 'unsure') return Boolean(c.uncertainty_notes);
    return matchText([c.run_id, c.case_id, c.status, c.outcome, c.urgency, c.uncertainty_notes, banks.join(',')]);
  });
  const steps = activity.steps.filter((s) =>
    matchText([s.run_id, s.case_id, s.kind, s.tool, s.result, s.reasoning, s.uncertainty]),
  );
  const events = activity.events.filter((e) =>
    matchText([e.run_id, e.n, e.kind, e.status, e.ignore_reason]),
  );

  const selectedCaseSteps = selectedCase
    ? activity.steps
        .filter((s) => s.run_id === selectedCase.run_id && s.case_id === selectedCase.case_id)
        .sort((a, b) => a.seq - b.seq)
    : [];
  const selectedCaseFreezes = selectedCase
    ? activity.freezes.filter(
        (f) => f.run_id === selectedCase.run_id && f.case_id === selectedCase.case_id,
      )
    : [];

  return (
    <div className="bento-card p-6">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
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
              onClick={() => setView(key)}
              className={`rounded-full px-3.5 py-1.5 text-[12px] font-medium transition-colors ${
                view === key ? 'bg-[#0F172A] text-white' : 'text-slate-700 hover:text-slate-950'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <AppIcon
              name="search"
              className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-500"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search"
              spellCheck={false}
              aria-label="Search activity"
              className="rounded-full border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-4 text-[12px] text-slate-900 placeholder:text-slate-500 focus:border-slate-900 focus:bg-white focus:outline-none"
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
            onClick={() =>
              view === 'FREEZES'
                ? downloadCsvFile(
                    'admin-freezes.csv',
                    ['run', 'case', 'bank', 'account', 'amount', 'basis', 'kind', 'status', 'reject_reason'],
                    freezes.map((f) => [f.run_id, f.case_id, f.bank, f.account_id, f.amount, f.basis, f.kind, f.status, f.reject_reason]),
                  )
                : downloadCsvFile(
                    'admin-cases.csv',
                    ['run', 'case', 'banks', 'status', 'outcome', 'urgency', 'llm_cost'],
                    cases.map((c) => [c.run_id, c.case_id, safeParseStringArray(c.banks_json).join('|'), c.status, c.outcome, c.urgency, c.llm_cost]),
                  )
            }
            className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-[12px] font-semibold text-slate-700 hover:bg-slate-50"
          >
            <AppIcon name="download" className="h-3.5 w-3.5" /> CSV
          </button>
        </div>
      </div>

      {view === 'FREEZES' && (
        <div className="divide-y divide-slate-100">
          {freezes.length === 0 ? (
            <p className="py-12 text-center text-[13px] text-slate-600">No freezes</p>
          ) : (
            freezes.map((f) => {
              const key = `f-${f.id}`;
              const open = expandedKey === key;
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
                      <span className="hidden rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[10px] font-semibold text-slate-700 sm:inline">
                        {f.kind ?? 'PENDING'}
                      </span>
                      <span className="font-mono text-[13px] font-bold text-slate-950 tabular-nums">
                        {formatTk(f.amount)}
                      </span>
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
            <p className="py-12 text-center text-[13px] text-slate-600">No cases</p>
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
            <p className="py-12 text-center text-[13px] text-slate-600">No steps</p>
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
                  <div className="flex items-center gap-2 font-mono text-[11px] text-slate-600">
                    <span>{formatShortTime(s.city_ts || s.real_ts)}</span>
                    {s.result && <StatusPill status={s.result} />}
                  </div>
                </div>
                {s.reasoning && <p className="mt-2 leading-relaxed text-slate-800">{s.reasoning}</p>}
                {s.uncertainty && (
                  <p className="mt-2 flex items-center gap-1.5 rounded-xl bg-amber-50 px-2.5 py-1.5 text-[11px] font-medium text-amber-900 ring-1 ring-amber-200">
                    <AppIcon name="danger" className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                    {s.uncertainty}
                  </p>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {view === 'EVENTS' && (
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
                    No events
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Admin Read-Only Case Inspector Drawer */}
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
              <button
                type="button"
                onClick={() => setSelectedCase(null)}
                aria-label="Close"
                className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 text-slate-700 hover:bg-slate-200"
              >
                <AppIcon name="close" className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto thin-scroll">
              {selectedCase.uncertainty_notes && (
                <div className="rounded-2xl border border-amber-300 bg-amber-50 p-3 text-[12px] font-medium text-amber-950">
                  {selectedCase.uncertainty_notes}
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
                            {formatTk(f.amount)}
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
                  Steps ({selectedCaseSteps.length})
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
                          <p className="mt-1.5 leading-snug text-slate-800">{s.reasoning}</p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
