'use client';

import { useEffect, useRef, useState } from 'react';
import type { BankCaseListItem } from '@/api/client';
import { downloadCsvFile, formatDateGroup, formatShortTime, formatUsd } from '@/lib/format';
import { AppIcon } from '../ui/AppIcon';
import { BankAvatar, BankChip } from '../ui/BrandMark';
import { StatusPill } from '../ui/StatusPill';

interface Props {
  bankId: string;
  cases: BankCaseListItem[];
  searchQuery: string;
  onSearchChange: (val: string) => void;
  onOpenCase: (item: BankCaseListItem) => void;
}

type QuickFilter = 'ALL' | 'URGENT' | 'CROSS' | 'UNSURE' | 'LINKED' | 'CLOSED';
type SortKey = 'NEWEST' | 'URGENCY' | 'COST';

const URGENCY_RANK: Record<string, number> = {
  CRITICAL: 4,
  HIGH: 3,
  NORMAL: 2,
  LOW: 1,
};

export function CasesView({ bankId, cases, searchQuery, onSearchChange, onOpenCase }: Props) {
  const [filter, setFilter] = useState<QuickFilter>('ALL');
  const [outcomeFilter, setOutcomeFilter] = useState('ALL');
  const [sortBy, setSortBy] = useState<SortKey>('NEWEST');
  const searchRef = useRef<HTMLInputElement | null>(null);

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

  const q = searchQuery.trim().toLowerCase();
  const effectiveFilter: QuickFilter =
    q === 'urgent'
      ? 'URGENT'
      : q === 'cross'
        ? 'CROSS'
        : q === 'unsure'
          ? 'UNSURE'
          : q === 'linked'
            ? 'LINKED'
            : filter;

  const filtered = cases
    .filter((c) => {
      if (effectiveFilter === 'URGENT' && c.urgency !== 'HIGH' && c.urgency !== 'CRITICAL') return false;
      if (effectiveFilter === 'CROSS' && !c.is_cross_bank) return false;
      if (effectiveFilter === 'UNSURE' && !c.uncertainty_notes) return false;
      if (effectiveFilter === 'LINKED' && c.linked_case_ids.length === 0) return false;
      if (effectiveFilter === 'CLOSED' && c.status !== 'CLOSED') return false;
      if (
        outcomeFilter !== 'ALL' &&
        (c.outcome ?? '').toUpperCase() !== outcomeFilter &&
        c.status.toUpperCase() !== outcomeFilter
      ) {
        return false;
      }

      if (!q || ['urgent', 'cross', 'unsure', 'linked'].includes(q)) return true;
      const haystack = [
        c.run_id,
        c.case_id,
        c.status,
        c.outcome ?? '',
        c.urgency,
        c.uncertainty_notes ?? '',
        ...c.own_victim_accounts,
        ...c.own_suspect_accounts,
        ...c.other_banks,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    })
    .sort((a, b) => {
      if (sortBy === 'URGENCY') {
        return (URGENCY_RANK[b.urgency] ?? 0) - (URGENCY_RANK[a.urgency] ?? 0);
      }
      if (sortBy === 'COST') return b.llm_cost - a.llm_cost;
      return (b.opened_at ?? '').localeCompare(a.opened_at ?? '');
    });

  const grouped = new Map<string, BankCaseListItem[]>();
  for (const c of filtered) {
    const key = sortBy === 'NEWEST' ? formatDateGroup(c.opened_at) : `Sorted by ${sortBy.toLowerCase()}`;
    const list = grouped.get(key) ?? [];
    list.push(c);
    grouped.set(key, list);
  }

  return (
    <div className="bento-card p-6">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1 rounded-full bg-slate-100 p-1">
          {([
            ['ALL', 'All'],
            ['URGENT', 'Urgent'],
            ['CROSS', 'Cross-bank'],
            ['UNSURE', 'Unsure'],
            ['LINKED', 'Linked'],
            ['CLOSED', 'Closed'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setFilter(key);
                if (['urgent', 'cross', 'unsure', 'linked'].includes(q)) onSearchChange('');
              }}
              className={`rounded-full px-3.5 py-1.5 text-[12px] font-medium transition-colors ${
                effectiveFilter === key
                  ? 'bg-[#0F172A] text-white'
                  : 'text-slate-700 hover:text-slate-950'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-52">
            <AppIcon
              name="search"
              className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-500"
            />
            <input
              ref={searchRef}
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search (/)"
              spellCheck={false}
              aria-label="Search cases"
              className="w-full rounded-full border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-4 text-[12px] text-slate-900 placeholder:text-slate-500 focus:border-slate-900 focus:bg-white focus:outline-none"
            />
          </div>

          <label className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-[12px] font-medium text-slate-700">
            <select
              value={outcomeFilter}
              onChange={(e) => setOutcomeFilter(e.target.value)}
              aria-label="Filter cases by outcome"
              className="bg-transparent font-semibold text-slate-950 focus:outline-none"
            >
              <option value="ALL">All outcomes</option>
              {['OPEN', 'GATHERING', 'DECIDING', 'ACTED', 'RECOVERED', 'PARTIAL', 'LOST', 'REJECTED', 'RELEASED', 'RELEASE_REFUSED', 'DUPLICATE'].map((o) => (
                <option key={o} value={o}>{o}</option>
              ))}
            </select>
          </label>

          <label className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-[12px] font-medium text-slate-700">
            <AppIcon name="sort" className="h-3.5 w-3.5 text-slate-500" />
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              aria-label="Sort cases"
              className="bg-transparent font-semibold text-slate-950 focus:outline-none"
            >
              <option value="NEWEST">Newest</option>
              <option value="URGENCY">Urgency</option>
              <option value="COST">Cost</option>
            </select>
          </label>

          {(filter !== 'ALL' || outcomeFilter !== 'ALL' || searchQuery.trim().length > 0) && (
            <button
              type="button"
              onClick={() => {
                setFilter('ALL');
                setOutcomeFilter('ALL');
                onSearchChange('');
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
                `${bankId.toLowerCase()}-cases.csv`,
                ['run', 'case', 'status', 'outcome', 'urgency', 'cross_bank', 'llm_cost', 'opened_at'],
                filtered.map((c) => [c.run_id, c.case_id, c.status, c.outcome, c.urgency, c.is_cross_bank, c.llm_cost, c.opened_at]),
              )
            }
            className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-[12px] font-semibold text-slate-700 hover:bg-slate-50"
          >
            <AppIcon name="download" className="h-3.5 w-3.5" /> CSV
          </button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="py-14 text-center text-[13px] text-slate-600">No {bankId} cases</div>
      ) : (
        <div className="space-y-6">
          {[...grouped.entries()].map(([dateLabel, items]) => (
            <div key={dateLabel}>
              <div className="mb-2 flex items-center justify-between border-b border-slate-200/80 pb-2 text-[11px] font-semibold text-slate-600">
                <span className="font-mono">{dateLabel}</span>
                <span className="tabular-nums">{items.length}</span>
              </div>

              <div className="divide-y divide-slate-100">
                {items.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => onOpenCase(c)}
                    className="group flex w-full flex-col gap-2 rounded-2xl px-2 py-3.5 text-left transition-colors hover:bg-slate-50 sm:flex-row sm:items-center sm:justify-between focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/25"
                  >
                    <div className="flex min-w-0 items-start gap-3">
                      <BankAvatar
                        bankId={c.is_cross_bank ? c.other_banks[0] ?? bankId : bankId}
                        subBadge={c.urgency === 'HIGH' || c.urgency === 'CRITICAL'}
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[14px] font-semibold text-slate-950">
                            {c.run_id}/{c.case_id}
                          </span>
                          {c.own_victim_accounts.map((a) => (
                            <span
                              key={a}
                              className="rounded-full bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-medium text-slate-700"
                            >
                              {a}
                            </span>
                          ))}
                          {c.is_cross_bank &&
                            c.other_banks.map((ob) => <BankChip key={ob} bankId={ob} />)}
                          {c.linked_case_ids.length > 0 && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-800">
                              <AppIcon name="link" className="h-3 w-3" /> {c.linked_case_ids.length}
                            </span>
                          )}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                          <span className="font-mono">{formatShortTime(c.opened_at)}</span>
                          <span>·</span>
                          <span className="tabular-nums">{c.own_freezes_count} freezes</span>
                          {(c.urgency === 'HIGH' || c.urgency === 'CRITICAL') && (
                            <span className="inline-flex items-center gap-1 font-semibold text-orange-700">
                              <AppIcon name="danger" className="h-3 w-3" /> {c.urgency}
                            </span>
                          )}
                        </div>
                        {c.uncertainty_notes && (
                          <p className="mt-1.5 inline-flex items-center gap-1 rounded-xl bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-900 ring-1 ring-amber-200">
                            <AppIcon name="danger" className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                            <span className="line-clamp-1">{c.uncertainty_notes}</span>
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center justify-end gap-2.5 pl-12 sm:pl-0">
                      <span className="font-mono text-[12px] font-semibold text-slate-700 tabular-nums">
                        {formatUsd(c.llm_cost)}
                      </span>
                      <StatusPill
                        status={c.outcome ?? c.status}
                        variant={c.outcome ? 'solid' : 'soft'}
                      />
                      <AppIcon
                        name="chevronRight"
                        className="h-4 w-4 text-slate-400 transition-transform group-hover:translate-x-0.5 group-hover:text-slate-800"
                      />
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
