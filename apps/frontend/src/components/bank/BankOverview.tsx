'use client';

import { useState, type FormEvent } from 'react';
import type { AdminFreezeRow, BankCaseListItem } from '@/api/client';
import { formatShortTime, formatTk, formatUsd } from '@/lib/format';
import { AppIcon } from '../ui/AppIcon';
import { BankAvatar } from '../ui/BrandMark';
import {
  HatchedColumnFunnel,
  HatchedLimitBar,
  HatchedVolumeCard,
  IridescentInsightCard,
} from '../ui/DataViz';
import { StatusPill } from '../ui/StatusPill';

interface Props {
  bankId: string;
  cases: BankCaseListItem[];
  freezes: AdminFreezeRow[];
  activeNoticeCount: number;
  activeDocCount: number;
  ruleChangeCount: number;
  searchQuery: string;
  onSearchChange: (val: string) => void;
  onOpenCase: (item: BankCaseListItem) => void;
  onNavigateTab: (tab: 'CASES' | 'FREEZES' | 'NOTICES' | 'DOCUMENTS') => void;
  onQuickAddNotice: (body: string) => Promise<void>;
}

export function BankOverview({
  bankId,
  cases,
  freezes,
  activeNoticeCount,
  activeDocCount,
  ruleChangeCount,
  searchQuery,
  onSearchChange,
  onOpenCase,
  onNavigateTab,
  onQuickAddNotice,
}: Props) {
  const [noticeDraft, setNoticeDraft] = useState('');
  const [savingNotice, setSavingNotice] = useState(false);

  const openCases = cases.filter((c) => c.status === 'OPEN' || c.status === 'GATHERING');
  const activeFreezes = freezes.filter((f) => f.status === 'ACTIVE');
  const reviewFreezes = freezes.filter(
    (f) => f.status === 'STARTING' || f.status === 'UNDER_REVIEW',
  );
  const failedFreezes = freezes.filter((f) => f.status === 'REJECTED' || f.status === 'LAPSED');
  const unsureCases = cases.filter((c) => Boolean(c.uncertainty_notes));
  const crossBankCases = cases.filter((c) => c.is_cross_bank);
  const linkedCases = cases.filter((c) => c.linked_case_ids.length > 0);
  const closedCases = cases.filter((c) => c.status === 'CLOSED');
  const outcomeCounts = new Map<string, number>();
  for (const c of closedCases) {
    if (c.outcome) outcomeCounts.set(c.outcome, (outcomeCounts.get(c.outcome) ?? 0) + 1);
  }
  const outcomeEntries = [...outcomeCounts.entries()].sort((a, b) => b[1] - a[1]);

  const frozenValue = activeFreezes.reduce((s, f) => s + Number(f.amount || 0), 0);
  const totalFreezeValue = Math.max(
    freezes.reduce((s, f) => s + Number(f.amount || 0), 0),
    1,
  );
  const reviewValue = reviewFreezes.reduce((s, f) => s + Number(f.amount || 0), 0);
  const failedValue = failedFreezes.reduce((s, f) => s + Number(f.amount || 0), 0);
  const freezeAcceptPct =
    freezes.length > 0 ? Math.round((activeFreezes.length / freezes.length) * 100) : 0;
  const crossBankPct =
    cases.length > 0 ? Math.round((crossBankCases.length / cases.length) * 100) : 0;

  const handleNoticeSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!noticeDraft.trim()) return;
    setSavingNotice(true);
    try {
      await onQuickAddNotice(noticeDraft.trim());
      setNoticeDraft('');
    } finally {
      setSavingNotice(false);
    }
  };

  return (
    <div className="space-y-5">
      {(reviewFreezes.length > 0 || unsureCases.length > 0 || linkedCases.length > 0) && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-amber-200 bg-amber-50/75 px-4 py-2.5 text-[12px] text-amber-950">
          <AppIcon name="danger" className="h-4 w-4 shrink-0 text-amber-600" />
          <span className="font-semibold">Attention</span>
          {reviewFreezes.length > 0 && (
            <button
              type="button"
              onClick={() => onNavigateTab('FREEZES')}
              className="rounded-full bg-white px-2.5 py-0.5 font-semibold text-amber-900 shadow-xs hover:bg-amber-100"
            >
              {reviewFreezes.length} freeze{reviewFreezes.length === 1 ? '' : 's'} pending/review
            </button>
          )}
          {unsureCases.length > 0 && (
            <button
              type="button"
              onClick={() => {
                onSearchChange('UNSURE');
                onNavigateTab('CASES');
              }}
              className="rounded-full bg-white px-2.5 py-0.5 font-semibold text-orange-800 shadow-xs hover:bg-orange-50"
            >
              {unsureCases.length} unsure case{unsureCases.length === 1 ? '' : 's'}
            </button>
          )}
          {linkedCases.length > 0 && (
            <button
              type="button"
              onClick={() => {
                onSearchChange('LINKED');
                onNavigateTab('CASES');
              }}
              className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-0.5 font-semibold text-blue-800 shadow-xs hover:bg-blue-50"
            >
              <AppIcon name="link" className="h-3 w-3" />
              {linkedCases.length} linked
            </button>
          )}
        </div>
      )}
      <div className="grid gap-5 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-8">
          <HatchedColumnFunnel
            title={`${bankId} Pipeline`}
            baselineIdx={0}
            stages={[
              { label: 'Cases', subLabel: 'total', count: cases.length, tone: 'blue' },
              { label: 'Open', subLabel: 'gathering', count: openCases.length, tone: 'indigo' },
              { label: 'Frozen', subLabel: 'active', count: activeFreezes.length, tone: 'green' },
              { label: 'Review', subLabel: 'flagged', count: unsureCases.length + reviewFreezes.length, tone: 'amber' },
              { label: 'Closed', subLabel: 'done', count: closedCases.length, tone: 'navy' },
            ]}
            onSelectStage={(idx) => onNavigateTab(idx === 2 ? 'FREEZES' : 'CASES')}
            explorePrompt={{
              query: searchQuery,
              onQueryChange: onSearchChange,
              suggestions: [
                { label: '/urgent', token: 'URGENT' },
                { label: '/cross-bank', token: 'CROSS' },
                { label: '/unsure', token: 'UNSURE' },
                { label: '/linked', token: 'LINKED' },
                { label: '/recovered', token: 'RECOVERED' },
              ],
              onApplyToken: (token) => {
                onSearchChange(token);
                onNavigateTab('CASES');
              },
            }}
          />
        </div>

        <div className="min-w-0 lg:col-span-4">
          <HatchedVolumeCard
            title="Frozen Value"
            heroValue={formatTk(frozenValue)}
            badgeText={`${activeFreezes.length} active`}
            badgeTone="green"
            items={[
              {
                label: 'Active',
                displayValue: formatTk(frozenValue),
                pct: (frozenValue / totalFreezeValue) * 100,
                tone: 'green',
              },
              {
                label: 'Starting / Review',
                displayValue: formatTk(reviewValue),
                pct: (reviewValue / totalFreezeValue) * 100,
                tone: 'amber',
              },
              {
                label: 'Rejected / Lapsed',
                displayValue: formatTk(failedValue),
                pct: (failedValue / totalFreezeValue) * 100,
                tone: 'rose',
              },
            ]}
            footnote={`${freezes.length} total`}
          />
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-12">
        <div className="min-w-0 space-y-5 lg:col-span-8">
          <section className="bento-card p-6">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-[16px] font-semibold tracking-[-0.015em] text-[#111111]">
                Ratios
              </h3>
              <span className="rounded-full border border-black/[0.06] bg-white px-3 py-1 text-[11px] font-medium text-slate-600">
                {bankId}
              </span>
            </div>
            <div className="flex flex-col gap-5 sm:flex-row">
              <HatchedLimitBar
                label="Freeze accept"
                usedText={`${activeFreezes.length}/${freezes.length}`}
                pct={freezeAcceptPct}
                tone="orange"
              />
              <HatchedLimitBar
                label="Cross-bank"
                usedText={`${crossBankCases.length}/${cases.length}`}
                pct={crossBankPct}
                tone="blue"
              />
            </div>
            {outcomeEntries.length > 0 && (
              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-black/[0.04] pt-4">
                {outcomeEntries.map(([outcome, count]) => (
                  <button
                    key={outcome}
                    type="button"
                    onClick={() => {
                      onSearchChange(outcome);
                      onNavigateTab('CASES');
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-800 transition-colors hover:border-slate-900 hover:bg-white"
                  >
                    <span>{outcome.replace(/_/g, ' ')}</span>
                    <span className="rounded-full bg-[#0F172A] px-1.5 py-0.5 font-mono text-[10px] text-white tabular-nums">
                      {count}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className="bento-card p-6">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-[16px] font-semibold tracking-[-0.015em] text-[#111111]">
                Recent Cases
              </h3>
              <button
                type="button"
                onClick={() => onNavigateTab('CASES')}
                className="inline-flex items-center gap-1 rounded-full border border-black/[0.06] bg-white px-3 py-1.5 text-[12px] font-medium text-slate-700 transition-colors hover:bg-[#F5F6F8]"
              >
                All ({cases.length}) <AppIcon name="arrowRight" className="h-3.5 w-3.5" />
              </button>
            </div>

            {cases.length === 0 ? (
              <p className="py-10 text-center text-[13px] text-slate-500">No cases</p>
            ) : (
              <div className="divide-y divide-black/[0.04]">
                {cases.slice(0, 5).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => onOpenCase(c)}
                    className="flex w-full items-center justify-between gap-3 rounded-2xl px-2 py-3 text-left transition-colors hover:bg-[#F8F9FB] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#111111]/25"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <BankAvatar
                        bankId={c.is_cross_bank ? c.other_banks[0] ?? bankId : bankId}
                        subBadge={c.urgency === 'HIGH' || c.urgency === 'CRITICAL'}
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[13px] font-semibold text-[#111111]">
                            {c.run_id}/{c.case_id}
                          </span>
                          {c.own_victim_accounts.slice(0, 1).map((a) => (
                            <span
                              key={a}
                              className="rounded-full bg-[#F3F4F6] px-2 py-0.5 font-mono text-[10px] text-slate-600"
                            >
                              {a}
                            </span>
                          ))}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                          <span className="font-mono">{formatShortTime(c.opened_at)}</span>
                          {c.is_cross_bank && (
                            <span className="font-medium text-orange-600">
                              {c.other_banks.join(', ')}
                            </span>
                          )}
                          {c.linked_case_ids.length > 0 && (
                            <span className="inline-flex items-center gap-0.5 font-medium text-blue-600">
                              <AppIcon name="link" className="h-3 w-3" /> {c.linked_case_ids.length}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2.5">
                      <span className="hidden font-mono text-[12px] text-slate-500 sm:inline tabular-nums">
                        {formatUsd(c.llm_cost)}
                      </span>
                      <StatusPill
                        status={c.outcome ?? c.status}
                        variant={c.outcome ? 'solid' : 'soft'}
                      />
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>

        <div className="min-w-0 space-y-5 lg:col-span-4">
          <section className="bento-card p-6">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-[16px] font-semibold tracking-[-0.015em] text-[#111111]">
                Live Notice
              </h3>
              <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                Q&amp;A only
              </span>
            </div>
            <form onSubmit={handleNoticeSubmit} className="space-y-3">
              <textarea
                rows={3}
                value={noticeDraft}
                onChange={(e) => setNoticeDraft(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && noticeDraft.trim()) {
                    e.preventDefault();
                    void handleNoticeSubmit(e);
                  }
                }}
                placeholder="Branch hours, maintenance..."
                aria-label="Notice text"
                className="w-full resize-none rounded-2xl border border-blue-200 bg-[#F8FAFF] px-3.5 py-2.5 text-[13px] text-[#111111] placeholder:text-slate-400 focus:border-[#1D63FF] focus:bg-white focus:outline-none"
              />
              <button
                type="submit"
                disabled={savingNotice || !noticeDraft.trim()}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-full bg-[#111111] py-2.5 text-[13px] font-semibold text-white transition-colors hover:bg-[#262626] disabled:opacity-50"
              >
                <AppIcon name="plus" className="h-4 w-4" />
                {savingNotice ? 'Saving' : 'Publish'}
              </button>
            </form>
            <div className="mt-3 flex items-center justify-between text-[11px] text-slate-500">
              <span className="tabular-nums">{activeNoticeCount} active</span>
              <button
                type="button"
                onClick={() => onNavigateTab('NOTICES')}
                className="font-semibold text-[#111111] hover:underline"
              >
                Manage
              </button>
            </div>
          </section>

          <IridescentInsightCard
            slides={[
              {
                badge: 'Freeze Rate',
                headline: freezes.length > 0 ? `${freezeAcceptPct}%` : '—',
                title: `${activeFreezes.length}/${freezes.length} active`,
              },
              {
                badge: 'Cross-Bank',
                headline: `${crossBankCases.length}`,
                title: `${linkedCases.length} linked cases`,
              },
              {
                badge: 'Unsure',
                headline: `${unsureCases.length}`,
                title: `${unsureCases.length} flagged`,
              },
              {
                badge: 'Documents',
                headline: `${activeDocCount}`,
                title: ruleChangeCount > 0 ? `${ruleChangeCount} withdrawn` : 'Read-only active',
              },
            ]}
          />
        </div>
      </div>
    </div>
  );
}
