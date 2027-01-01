'use client';

import { useState } from 'react';
import type { AdminCostsResponse } from '@/api/client';
import { downloadCsvFile, formatShortTime, formatUsd } from '@/lib/format';
import { AppIcon } from '../ui/AppIcon';
import { BankChip } from '../ui/BrandMark';
import { HatchedLimitBar, HatchedVolumeCard } from '../ui/DataViz';
import { StatusPill } from '../ui/StatusPill';

interface Props {
  costs: AdminCostsResponse;
}

type SortKey = 'COST' | 'TIME' | 'CASE';

export function AdminCosts({ costs }: Props) {
  const [sortBy, setSortBy] = useState<SortKey>('COST');

  const avg = costs.case_count > 0 ? costs.total_llm_cost / costs.case_count : 0;
  const maxCase = costs.cases.reduce((m, c) => Math.max(m, c.llm_cost), 0);

  const bankTotals = new Map<string, number>();
  for (const c of costs.cases) {
    const share = c.banks.length > 0 ? c.llm_cost / c.banks.length : c.llm_cost;
    for (const b of c.banks) {
      bankTotals.set(b, (bankTotals.get(b) ?? 0) + share);
    }
  }
  const bankEntries = [...bankTotals.entries()].sort((a, b) => b[1] - a[1]);
  const totalDenom = Math.max(costs.total_llm_cost, 0.000001);

  const sorted = [...costs.cases].sort((a, b) => {
    if (sortBy === 'COST') return b.llm_cost - a.llm_cost;
    if (sortBy === 'CASE') return `${a.run_id}/${a.case_id}`.localeCompare(`${b.run_id}/${b.case_id}`);
    return (b.opened_at ?? '').localeCompare(a.opened_at ?? '');
  });

  return (
    <div className="space-y-5">
      <div className="grid gap-5 lg:grid-cols-12">
        <div className="lg:col-span-5">
          <HatchedVolumeCard
            title="Total LLM Cost"
            heroValue={formatUsd(costs.total_llm_cost)}
            badgeText={`${costs.case_count} cases`}
            badgeTone="green"
            items={[
              {
                label: 'Average',
                displayValue: formatUsd(avg),
                pct: maxCase > 0 ? (avg / maxCase) * 100 : 0,
                tone: 'blue',
              },
              {
                label: 'Max case',
                displayValue: formatUsd(maxCase),
                pct: maxCase > 0 ? 100 : 0,
                tone: 'orange',
              },
            ]}
          />
        </div>

        <section className="bento-card flex flex-col justify-between p-6 lg:col-span-7">
          <h3 className="mb-4 text-[16px] font-semibold tracking-[-0.015em] text-slate-950">
            By Bank
          </h3>
          {bankEntries.length === 0 ? (
            <p className="py-10 text-center text-[13px] text-slate-600">No data</p>
          ) : (
            <div className="space-y-3.5">
              {bankEntries.map(([bank, amount], idx) => (
                <HatchedLimitBar
                  key={bank}
                  label={bank}
                  usedText={formatUsd(amount)}
                  pct={(amount / totalDenom) * 100}
                  tone={idx === 0 ? 'orange' : idx === 1 ? 'blue' : 'green'}
                />
              ))}
            </div>
          )}
        </section>
      </div>

      <section className="bento-card p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-[16px] font-semibold tracking-[-0.015em] text-slate-950">
            Per-Case Cost
          </h3>
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-full bg-slate-100 p-0.5 text-[11px] font-semibold">
              {(['COST', 'TIME', 'CASE'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setSortBy(k)}
                  className={`rounded-full px-3 py-1 transition-colors ${
                    sortBy === k ? 'bg-[#0F172A] text-white' : 'text-slate-700 hover:text-slate-950'
                  }`}
                >
                  {k === 'COST' ? 'Highest' : k === 'TIME' ? 'Newest' : 'ID'}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() =>
                downloadCsvFile(
                  'llm-costs.csv',
                  ['run', 'case', 'banks', 'status', 'outcome', 'opened_at', 'llm_cost_usd'],
                  sorted.map((c) => [c.run_id, c.case_id, c.banks.join('|'), c.status, c.outcome, c.opened_at, c.llm_cost]),
                )
              }
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-[12px] font-semibold text-slate-700 hover:bg-slate-50"
            >
              <AppIcon name="download" className="h-3.5 w-3.5" /> CSV
            </button>
          </div>
        </div>
        <div className="overflow-x-auto thin-scroll">
          <table className="w-full text-left text-[13px]">
            <thead className="border-b border-slate-200 text-[11px] font-semibold text-slate-600">
              <tr>
                <th className="py-2.5 pr-4">Case</th>
                <th className="py-2.5 pr-4">Banks</th>
                <th className="py-2.5 pr-4">Status</th>
                <th className="py-2.5 pr-4">Outcome</th>
                <th className="py-2.5 pr-4">Time</th>
                <th className="py-2.5 text-right">USD</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sorted.map((c) => (
                <tr key={`${c.run_id}:${c.case_id}`} className="hover:bg-slate-50">
                  <td className="py-3 pr-4 font-mono font-semibold text-slate-950">
                    {c.run_id}/{c.case_id}
                  </td>
                  <td className="py-3 pr-4">
                    <div className="flex flex-wrap gap-1">
                      {c.banks.map((b) => (
                        <BankChip key={b} bankId={b} />
                      ))}
                    </div>
                  </td>
                  <td className="py-3 pr-4">
                    <StatusPill status={c.status} />
                  </td>
                  <td className="py-3 pr-4">
                    {c.outcome ? <StatusPill status={c.outcome} variant="solid" /> : '—'}
                  </td>
                  <td className="py-3 pr-4 font-mono text-[12px] text-slate-600">
                    {formatShortTime(c.opened_at)}
                  </td>
                  <td className="py-3 text-right font-mono font-bold text-slate-950 tabular-nums">
                    {formatUsd(c.llm_cost)}
                  </td>
                </tr>
              ))}
              {sorted.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-600">
                    No cases
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
