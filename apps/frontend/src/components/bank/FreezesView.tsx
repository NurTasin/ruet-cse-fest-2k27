'use client';

import { useState } from 'react';
import type { AdminFreezeRow } from '@/api/client';
import { downloadCsvFile, formatShortTime, formatTk } from '@/lib/format';
import { AppIcon } from '../ui/AppIcon';
import { BankAvatar } from '../ui/BrandMark';
import { StatusPill } from '../ui/StatusPill';

interface Props {
  bankId: string;
  freezes: AdminFreezeRow[];
  onOpenCaseById: (runId: string, caseId: string) => void;
}

type FreezeFilter = 'ALL' | 'ACTIVE' | 'TEMPORARY' | 'PERMANENT' | 'UNDER_REVIEW' | 'RELEASED' | 'ISSUES';
type SortKey = 'NEWEST' | 'AMOUNT' | 'STATUS';

export function FreezesView({ bankId, freezes, onOpenCaseById }: Props) {
  const [filter, setFilter] = useState<FreezeFilter>('ALL');
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('NEWEST');

  const activeCount = freezes.filter((f) => f.status === 'ACTIVE').length;
  const reviewCount = freezes.filter((f) => f.status === 'UNDER_REVIEW').length;
  const tempCount = freezes.filter((f) => f.kind === 'TEMPORARY' && f.status === 'ACTIVE').length;
  const releasedCount = freezes.filter((f) => f.status === 'RELEASED').length;
  const issueCount = freezes.filter((f) => f.status === 'REJECTED' || f.status === 'LAPSED').length;

  const q = search.trim().toLowerCase();
  const filtered = freezes
    .filter((f) => {
      if (filter === 'ACTIVE' && f.status !== 'ACTIVE') return false;
      if (filter === 'UNDER_REVIEW' && f.status !== 'UNDER_REVIEW') return false;
      if (filter === 'TEMPORARY' && f.kind !== 'TEMPORARY') return false;
      if (filter === 'PERMANENT' && f.kind !== 'PERMANENT') return false;
      if (filter === 'RELEASED' && f.status !== 'RELEASED') return false;
      if (filter === 'ISSUES' && f.status !== 'REJECTED' && f.status !== 'LAPSED') return false;
      if (!q) return true;
      return `${f.run_id}/${f.case_id} ${f.freeze_id ?? ''} ${f.account_id} ${f.basis ?? ''} ${f.status} ${f.reject_reason ?? ''}`
        .toLowerCase()
        .includes(q);
    })
    .sort((a, b) => {
      if (sortBy === 'AMOUNT') return b.amount - a.amount;
      if (sortBy === 'STATUS') return a.status.localeCompare(b.status);
      return b.id - a.id;
    });

  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: 'Active', value: activeCount, tone: 'text-emerald-700', icon: 'shield' as const },
          { label: 'Temporary', value: tempCount, tone: 'text-blue-700', icon: 'clock' as const },
          { label: 'Under Review', value: reviewCount, tone: 'text-amber-700', icon: 'refresh' as const },
          { label: 'Rejected / Lapsed', value: issueCount, tone: 'text-orange-700', icon: 'danger' as const },
        ].map(({ label, value, tone, icon }) => (
          <div key={label} className="bento-card flex items-center justify-between p-5">
            <div>
              <div className="text-[12px] font-medium text-slate-600">{label}</div>
              <div className={`mt-1 text-[28px] font-semibold leading-none tabular-nums ${tone}`}>
                {value}
              </div>
            </div>
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-slate-100 text-slate-600">
              <AppIcon name={icon} className="h-4 w-4" />
            </div>
          </div>
        ))}
      </div>

      <div className="bento-card p-6">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1 rounded-full bg-slate-100 p-1">
            {([
              ['ALL', `All (${freezes.length})`],
              ['ACTIVE', `Active (${activeCount})`],
              ['TEMPORARY', 'Temporary'],
              ['PERMANENT', 'Permanent'],
              ['UNDER_REVIEW', `Review (${reviewCount})`],
              ['RELEASED', `Released (${releasedCount})`],
              ['ISSUES', `Issues (${issueCount})`],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`rounded-full px-3.5 py-1.5 text-[12px] font-medium transition-colors ${
                  filter === key ? 'bg-[#0F172A] text-white' : 'text-slate-700 hover:text-slate-950'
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
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search account, basis..."
                spellCheck={false}
                aria-label="Search freezes"
                className="w-48 rounded-full border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-[12px] text-slate-900 placeholder:text-slate-500 focus:border-slate-900 focus:bg-white focus:outline-none"
              />
            </div>
            <label className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-[12px] font-medium text-slate-700">
              <AppIcon name="sort" className="h-3.5 w-3.5 text-slate-500" />
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortKey)}
                aria-label="Sort freezes"
                className="bg-transparent font-semibold text-slate-950 focus:outline-none"
              >
                <option value="NEWEST">Newest</option>
                <option value="AMOUNT">Amount</option>
                <option value="STATUS">Status</option>
              </select>
            </label>
            {(filter !== 'ALL' || search.trim().length > 0) && (
              <button
                type="button"
                onClick={() => {
                  setFilter('ALL');
                  setSearch('');
                }}
                className="inline-flex items-center gap-1 rounded-full border border-orange-200 bg-orange-50 px-3 py-1.5 text-[12px] font-semibold text-orange-800 hover:bg-orange-100"
              >
                <AppIcon name="close" className="h-3 w-3" /> Clear
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                downloadCsvFile(
                  `${bankId.toLowerCase()}-freezes.csv`,
                  ['run', 'case', 'freeze_id', 'account', 'amount', 'basis', 'kind', 'status', 'reject_reason'],
                  filtered.map((f) => [f.run_id, f.case_id, f.freeze_id, f.account_id, f.amount, f.basis, f.kind, f.status, f.reject_reason]),
                )
              }
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-[12px] font-semibold text-slate-700 hover:bg-slate-50"
            >
              <AppIcon name="download" className="h-3.5 w-3.5" /> CSV
            </button>
          </div>
        </div>

        {filtered.length === 0 ? (
          <p className="py-12 text-center text-[13px] text-slate-600">No {bankId} freezes</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {filtered.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => onOpenCaseById(f.run_id, f.case_id)}
                className="group flex w-full flex-col gap-2 rounded-2xl px-2 py-3.5 text-left transition-colors hover:bg-slate-50 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <BankAvatar bankId={f.bank} size="sm" subBadge={f.status === 'UNDER_REVIEW'} />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[13px] font-semibold text-slate-950">
                        {f.account_id}
                      </span>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-medium text-slate-700">
                        {f.run_id}/{f.case_id}
                      </span>
                      {f.kind && <StatusPill status={f.kind} />}
                      {f.renewed ? (
                        <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-800">
                          Renewed
                        </span>
                      ) : null}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-600">
                      <span>{formatShortTime(f.created_at)}</span>
                      <span>· {f.basis ?? '—'}</span>
                      {f.freeze_id && <span>· {f.freeze_id}</span>}
                    </div>
                    {f.reject_reason && (
                      <div className="mt-1 font-mono text-[11px] font-semibold text-orange-800">
                        {f.reject_reason}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-3 pl-11 sm:pl-0">
                  <span className="font-mono text-[14px] font-bold text-slate-950 tabular-nums">
                    {formatTk(f.amount)}
                  </span>
                  <StatusPill status={f.status} variant="solid" />
                  <AppIcon name="chevronRight" className="h-4 w-4 text-slate-400 group-hover:text-slate-800" />
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
