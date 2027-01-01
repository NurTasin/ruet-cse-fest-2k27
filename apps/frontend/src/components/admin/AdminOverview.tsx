'use client';

import type {
  AdminActivityResponse,
  AdminCostsResponse,
  BankSummary,
  HealthResponse,
} from '@/api/client';
import { formatUsd, safeParseStringArray } from '@/lib/format';
import { AppIcon } from '../ui/AppIcon';
import {
  CheckMatrixCard,
  DotMatrixSparkline,
  HatchedColumnFunnel,
  HatchedVolumeCard,
  IridescentInsightCard,
  type MatrixCell,
} from '../ui/DataViz';

interface Props {
  health: HealthResponse | null;
  banks: BankSummary[];
  activity: AdminActivityResponse;
  costs: AdminCostsResponse;
  runScoped?: boolean;
  exploreQuery: string;
  onExploreQueryChange: (val: string) => void;
  onNavigateTab: (tab: 'BANKS' | 'ACTIVITY' | 'COSTS', filterFailure?: boolean, caseQuery?: string) => void;
}

export function AdminOverview({
  health,
  banks,
  activity,
  costs,
  runScoped = false,
  exploreQuery,
  onExploreQueryChange,
  onNavigateTab,
}: Props) {
  const { cases, freezes, steps, events } = activity;

  const activeFreezes = freezes.filter((f) => f.status === 'ACTIVE');
  const startingOrReview = freezes.filter(
    (f) => f.status === 'STARTING' || f.status === 'UNDER_REVIEW',
  );
  const failedFreezes = freezes.filter((f) => f.status === 'REJECTED' || f.status === 'LAPSED');
  const unsureCases = cases.filter((c) => Boolean(c.uncertainty_notes));
  const closedCases = cases.filter((c) => c.status === 'CLOSED');
  const crossBankCases = cases.filter((c) => safeParseStringArray(c.banks_json).length > 1);
  const ignoredEvents = events.filter((e) => e.status === 'ignored');
  const totalFreezeCount = Math.max(freezes.length, 1);
  const freezeAcceptRate =
    freezes.length > 0 ? Math.round((activeFreezes.length / freezes.length) * 100) : 0;
  const avgCost = costs.case_count > 0 ? costs.total_llm_cost / costs.case_count : 0;

  const bucketize = (items: Array<{ ts: string | null | undefined }>) => {
    const map = new Map<string, number>();
    for (const item of items) {
      const m = /T(\d{2}:\d{2})/.exec(item.ts ?? '');
      const key = m ? m[1] : 'Now';
      map.set(key, (map.get(key) ?? 0) + 1);
    }
    if (map.size === 0) return [{ label: '—', count: 0 }];
    return [...map.entries()].slice(-10).map(([label, count]) => ({ label, count }));
  };

  const matrixCells: MatrixCell[] = cases.slice(0, 21).map((c) => ({
    id: c.case_id,
    label: `${c.run_id}/${c.case_id} · ${c.outcome ?? c.status}`,
    state:
      c.outcome === 'REJECTED' || c.outcome === 'LOST' || c.outcome === 'RELEASE_REFUSED'
        ? 'risk'
        : c.status === 'CLOSED'
          ? 'done'
          : 'active',
  }));

  const outcomeCounts = new Map<string, number>();
  for (const c of closedCases) {
    if (c.outcome) outcomeCounts.set(c.outcome, (outcomeCounts.get(c.outcome) ?? 0) + 1);
  }
  const outcomeEntries = [...outcomeCounts.entries()].sort((a, b) => b[1] - a[1]);

  const eventCountTotal = runScoped
    ? events.length
    : health
      ? Object.values(health.event_counts ?? {}).reduce((a, b) => a + b, 0)
      : events.length;

  const connectedBanks = banks.filter((b) => b.connected).length;
  const approvedBanks = banks.filter((b) => b.approved && !b.suspended).length;

  return (
    <div className="space-y-5">
      <div className="grid gap-5 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-8">
          <HatchedColumnFunnel
            title="Case Pipeline"
            baselineIdx={1}
            stages={[
              { label: 'Events', subLabel: 'ingested', count: eventCountTotal || events.length, tone: 'indigo' },
              { label: 'Cases', subLabel: 'opened', count: cases.length, tone: 'blue' },
              { label: 'Active', subLabel: 'freezes', count: activeFreezes.length, tone: 'green' },
              { label: 'Review', subLabel: 'flagged', count: unsureCases.length + startingOrReview.length, tone: 'amber' },
              { label: 'Closed', subLabel: 'resolved', count: closedCases.length, tone: 'navy' },
            ]}
            onSelectStage={(idx) => onNavigateTab('ACTIVITY', idx === 3)}
            explorePrompt={{
              query: exploreQuery,
              onQueryChange: onExploreQueryChange,
              suggestions: [
                { label: '/failures', token: 'FAILURES' },
                { label: '/rejected', token: 'REJECTED' },
                { label: '/cross-bank', token: 'CROSS' },
                { label: '/unsure', token: 'UNSURE' },
                { label: '/BCB', token: 'BCB' },
              ],
              onApplyToken: (token) => {
                onExploreQueryChange(token);
                onNavigateTab('ACTIVITY', token === 'FAILURES' || token === 'REJECTED');
              },
            }}
          />
        </div>

        <div className="min-w-0 lg:col-span-4">
          <HatchedVolumeCard
            title="LLM Cost"
            heroValue={formatUsd(costs.total_llm_cost)}
            badgeText={`${costs.case_count} cases`}
            badgeTone="green"
            items={[
              {
                label: 'Active freezes',
                displayValue: `${activeFreezes.length}`,
                pct: (activeFreezes.length / totalFreezeCount) * 100,
                tone: 'green',
              },
              {
                label: 'Starting / Review',
                displayValue: `${startingOrReview.length}`,
                pct: (startingOrReview.length / totalFreezeCount) * 100,
                tone: 'amber',
              },
              {
                label: 'Rejected / Lapsed',
                displayValue: `${failedFreezes.length}`,
                pct: (failedFreezes.length / totalFreezeCount) * 100,
                tone: 'rose',
              },
            ]}
            footnote={`avg ${formatUsd(avgCost)}/case`}
          />
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-4">
          <section className="bento-card flex h-full flex-col justify-between p-6">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-[#111111]">
                System Health
              </h3>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
                  health?.worker_alive
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-amber-50 text-amber-700'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    health?.worker_alive ? 'bg-emerald-500' : 'bg-amber-500'
                  }`}
                />
                {health?.worker_alive ? 'Alive' : 'Pending'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-2xl bg-[#F5F6F8] p-3">
                <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                  <AppIcon name="pulse" className="h-3.5 w-3.5 text-blue-600" /> In-flight
                </div>
                <div className="mt-1 text-[20px] font-semibold text-[#111111] tabular-nums">
                  {health?.in_flight ?? 0}
                </div>
              </div>
              <div className="rounded-2xl bg-[#F5F6F8] p-3">
                <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                  <AppIcon name="doc" className="h-3.5 w-3.5 text-indigo-600" /> Docs
                </div>
                <div className="mt-1 text-[20px] font-semibold text-[#111111] tabular-nums">
                  {health?.indexed_documents ?? 0}
                </div>
              </div>
              <div className="rounded-2xl bg-[#F5F6F8] p-3">
                <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                  <AppIcon name="database" className="h-3.5 w-3.5 text-emerald-600" /> Done
                </div>
                <div className="mt-1 text-[20px] font-semibold text-[#111111] tabular-nums">
                  {health?.event_counts?.done ?? events.filter((e) => e.status === 'done').length}
                </div>
              </div>
              <div className="rounded-2xl bg-[#F5F6F8] p-3">
                <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                  <AppIcon name="danger" className="h-3.5 w-3.5 text-orange-500" /> Ignored
                </div>
                <div className="mt-1 text-[20px] font-semibold text-[#111111] tabular-nums">
                  {health?.event_counts?.ignored ?? ignoredEvents.length}
                </div>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-black/[0.04] bg-[#FAFBFD] px-3.5 py-2.5 text-[11px] text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <AppIcon name="cpu" className="h-3.5 w-3.5 text-slate-500" />
                LLM: <strong className="text-[#111111]">{health?.llm_configured ? 'On' : 'Off'}</strong>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <AppIcon name="server" className="h-3.5 w-3.5 text-slate-500" />
                Runs: <strong className="text-[#111111] tabular-nums">{health?.active_runs?.length ?? 0}</strong>
              </span>
              <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                <AppIcon name="checkCircle" className="h-3.5 w-3.5" /> SQLite
              </span>
            </div>
          </section>
        </div>

        <div className="flex min-w-0 flex-col gap-5 lg:col-span-4">
          <DotMatrixSparkline
            title="Case Steps"
            value={steps.length.toLocaleString()}
            deltaLabel="closed"
            deltaText={`${closedCases.length}`}
            buckets={bucketize(steps.map((s) => ({ ts: s.city_ts || s.real_ts })))}
            tone="green"
          />
          <DotMatrixSparkline
            title="City Events"
            value={(eventCountTotal || events.length).toLocaleString()}
            deltaLabel="queued"
            deltaText={`${health?.event_counts?.new ?? 0}`}
            buckets={bucketize(events.map((e) => ({ ts: e.received_at })))}
            tone="blue"
          />
        </div>

        <div className="min-w-0 lg:col-span-4">
          <IridescentInsightCard
            slides={[
              {
                badge: 'Freeze Rate',
                headline: freezes.length > 0 ? `${freezeAcceptRate}%` : '—',
                title: `${activeFreezes.length}/${freezes.length} active`,
              },
              {
                badge: 'Cross-Bank',
                headline: `${crossBankCases.length}`,
                title: `${connectedBanks}/5 connected · ${approvedBanks}/5 approved`,
              },
              {
                badge: 'Unsure',
                headline: `${unsureCases.length}`,
                title: `${unsureCases.length} flagged cases`,
              },
              {
                badge: 'Cost/Case',
                headline: formatUsd(avgCost),
                title: `${formatUsd(costs.total_llm_cost)} total`,
              },
            ]}
          />
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-7">
          <CheckMatrixCard
            title="Case Matrix"
            count={`${closedCases.length}/${cases.length}`}
            cells={matrixCells}
            onCellClick={(caseId) => onNavigateTab('ACTIVITY', false, caseId)}
          />
        </div>
        <section className="bento-card flex min-w-0 flex-col justify-between p-6 lg:col-span-5">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-slate-900">
              Outcomes
            </h3>
            <span className="font-mono text-[11px] font-semibold text-slate-600 tabular-nums">
              {closedCases.length} closed
            </span>
          </div>
          {outcomeEntries.length === 0 ? (
            <p className="py-4 text-[12px] text-slate-500">No closed cases yet</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {outcomeEntries.map(([outcome, count]) => (
                <button
                  key={outcome}
                  type="button"
                  onClick={() => onNavigateTab('ACTIVITY', false, outcome)}
                  className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] font-semibold text-slate-800 transition-colors hover:border-slate-900 hover:bg-white"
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
      </div>
    </div>
  );
}
