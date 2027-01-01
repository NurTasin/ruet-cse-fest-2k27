'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { usePathname, useRouter } from 'next/navigation';
import {
  apiFetch,
  type AdminActivityResponse,
  type AdminCostsResponse,
  type BankSummary,
  type HealthResponse,
  type RunSummary,
} from '@/api/client';
import { useAutoRefresh } from '@/hooks/useAutoRefresh';
import { useAuth } from './AuthProvider';
import { AppIcon } from '../ui/AppIcon';
import { CommandPalette, type CommandItem } from '../ui/CommandPalette';
import { ToastBanner } from '../ui/ToastBanner';
import { TopNav } from '../ui/TopNav';

interface AdminContextValue {
  health: HealthResponse | null;
  banks: BankSummary[];
  runs: RunSummary[];
  runFilter: string;
  setRunFilter: (r: string) => void;
  onlyFailures: boolean;
  setOnlyFailures: (v: boolean) => void;
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  activity: AdminActivityResponse;
  costs: AdminCostsResponse;
  initialLoading: boolean;
  busyBankId: string | null;
  handleBankAction: (bankId: string, action: 'approve' | 'suspend') => Promise<void>;
  refresh: () => Promise<void>;
}

const AdminContext = createContext<AdminContextValue | null>(null);

const PAGE_TITLES: Record<string, string> = {
  '/admin': 'Overview',
  '/admin/banks': 'Banks',
  '/admin/activity': 'Activity',
  '/admin/costs': 'LLM Costs',
};

export function AdminDataProvider({ children }: { children: ReactNode }) {
  const { user, checked, logout } = useAuth();
  const router = useRouter();
  const pathname = usePathname() || '/admin';

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [banks, setBanks] = useState<BankSummary[]>([]);
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [runFilter, setRunFilter] = useState('');
  const [onlyFailures, setOnlyFailures] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [syncDegraded, setSyncDegraded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);
  const [busyBankId, setBusyBankId] = useState<string | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [toast, setToast] = useState<{ message: string; tone: 'error' | 'success' } | null>(null);
  const [activity, setActivity] = useState<AdminActivityResponse>({
    cases: [],
    freezes: [],
    steps: [],
    events: [],
  });
  const [costs, setCosts] = useState<AdminCostsResponse>({
    total_llm_cost: 0,
    case_count: 0,
    cases: [],
  });

  useEffect(() => {
    if (!checked) return;
    if (!user) router.replace('/login');
    else if (user.role !== 'ADMIN') router.replace('/bank');
  }, [checked, user, router]);

  const loadData = useCallback(async () => {
    if (!user || user.role !== 'ADMIN') return;
    setRefreshing(true);
    try {
      const qs = new URLSearchParams();
      if (runFilter) qs.set('run_id', runFilter);
      if (onlyFailures) qs.set('only_failures', 'true');
      const costQs = runFilter ? `?run_id=${encodeURIComponent(runFilter)}` : '';

      const [healthRes, banksRes, runsRes, actRes, costRes] = await Promise.allSettled([
        apiFetch<HealthResponse>('/health', { skipAuthRedirect: true }),
        apiFetch<{ banks: BankSummary[] }>('/api/admin/banks'),
        apiFetch<{ runs: RunSummary[] }>('/api/admin/runs'),
        apiFetch<AdminActivityResponse>(`/api/admin/activity?${qs.toString()}`),
        apiFetch<AdminCostsResponse>(`/api/admin/costs${costQs}`),
      ]);

      if (healthRes.status === 'fulfilled') setHealth(healthRes.value);
      if (banksRes.status === 'fulfilled') setBanks(banksRes.value.banks);
      if (runsRes.status === 'fulfilled') setRuns(runsRes.value.runs);
      if (actRes.status === 'fulfilled') setActivity(actRes.value);
      if (costRes.status === 'fulfilled') setCosts(costRes.value);
      setLastSyncedAt(new Date().toLocaleTimeString('en-GB', { hour12: false }));

      const firstErr = [banksRes, runsRes, actRes, costRes].find((r) => r.status === 'rejected');
      if (firstErr && firstErr.status === 'rejected') {
        setSyncDegraded(true);
        setToast({
          tone: 'error',
          message: firstErr.reason instanceof Error ? firstErr.reason.message : 'Sync failed',
        });
      } else {
        setSyncDegraded(false);
      }
    } finally {
      setRefreshing(false);
      setInitialLoading(false);
    }
  }, [user, runFilter, onlyFailures]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useAutoRefresh(loadData, autoRefresh && Boolean(user && user.role === 'ADMIN'), 4000);

  useEffect(() => {
    if (!toast || toast.tone !== 'success') return;
    const t = window.setTimeout(() => setToast(null), 3500);
    return () => window.clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const handleBankAction = useCallback(
    async (bankId: string, action: 'approve' | 'suspend') => {
      setBusyBankId(bankId);
      try {
        await apiFetch(`/api/admin/banks/${encodeURIComponent(bankId)}/${action}`, {
          method: 'POST',
        });
        setToast({
          tone: 'success',
          message: action === 'approve' ? `${bankId} approved` : `${bankId} suspended`,
        });
        await loadData();
      } catch (err) {
        setToast({
          tone: 'error',
          message: err instanceof Error ? err.message : `${bankId} ${action} failed`,
        });
      } finally {
        setBusyBankId(null);
      }
    },
    [loadData],
  );

  const pendingBankUsers = banks.reduce(
    (sum, b) => sum + b.users.filter((u) => !u.approved_at && !u.suspended).length,
    0,
  );
  const failureAlerts =
    activity.freezes.filter((f) => f.status === 'REJECTED' || f.status === 'LAPSED').length +
    activity.events.filter((e) => e.status === 'ignored').length;

  const activeRun = runs.find((r) => r.run_id === runFilter) ?? runs.find((r) => r.status === 'RUNNING');

  const commandItems = useMemo<CommandItem[]>(() => {
    const items: CommandItem[] = [
      { id: 'nav-overview', label: 'Overview', group: 'Page', href: '/admin', icon: 'chartUp' },
      { id: 'nav-banks', label: 'Banks & Access', group: 'Page', href: '/admin/banks', icon: 'bank' },
      { id: 'nav-activity', label: 'Activity & Failures', group: 'Page', href: '/admin/activity', icon: 'pulse' },
      { id: 'nav-costs', label: 'LLM Costs', group: 'Page', href: '/admin/costs', icon: 'database' },
      {
        id: 'act-fail',
        label: 'Show failures only',
        group: 'Filter',
        icon: 'danger',
        onSelect: () => {
          setOnlyFailures(true);
          router.push('/admin/activity');
        },
      },
      {
        id: 'act-all-runs',
        label: 'Clear run filter',
        group: 'Run',
        icon: 'calendar',
        onSelect: () => setRunFilter(''),
      },
    ];
    for (const r of runs) {
      items.push({
        id: `run-${r.run_id}`,
        label: `Filter run ${r.run_id}`,
        group: 'Run',
        meta: r.status,
        icon: 'clock',
        onSelect: () => setRunFilter(r.run_id),
      });
    }
    for (const c of activity.cases.slice(0, 10)) {
      items.push({
        id: `case-${c.id}`,
        label: `${c.run_id}/${c.case_id}`,
        group: 'Case',
        meta: c.outcome ?? c.status,
        icon: 'doc',
        onSelect: () => {
          setSearchQuery(c.case_id);
          router.push('/admin/activity');
        },
      });
    }
    return items;
  }, [runs, activity.cases, router]);

  if (!checked || !user || user.role !== 'ADMIN') {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm font-medium text-slate-600">
        Loading
      </div>
    );
  }

  return (
    <AdminContext.Provider
      value={{
        health,
        banks,
        runs,
        runFilter,
        setRunFilter,
        onlyFailures,
        setOnlyFailures,
        searchQuery,
        setSearchQuery,
        activity,
        costs,
        initialLoading,
        busyBankId,
        handleBankAction,
        refresh: loadData,
      }}
    >
      <div className="min-h-screen overflow-x-hidden pb-12">
        <TopNav
          tabs={[
            { href: '/admin', label: 'Overview', exact: true },
            { href: '/admin/banks', label: 'Banks', badge: pendingBankUsers || undefined },
            { href: '/admin/activity', label: 'Activity', badge: failureAlerts || undefined },
            { href: '/admin/costs', label: 'Costs' },
          ]}
          roleLabel="Admin"
          email={user.email}
          alertCount={failureAlerts}
          alertHref="/admin/activity?failures=1"
          onSearchClick={() => setPaletteOpen(true)}
          autoRefresh={autoRefresh}
          lastSyncedAt={lastSyncedAt}
          syncDegraded={syncDegraded}
          onToggleAutoRefresh={() => setAutoRefresh((v) => !v)}
          onManualRefresh={() => void loadData()}
          refreshing={refreshing}
          onLogout={() => void logout()}
        />

        <main className="mx-auto max-w-[1440px] px-4 pt-7 sm:px-6 lg:px-8">
          <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <h1 className="text-[32px] font-semibold leading-none tracking-[-0.03em] text-slate-950">
                {PAGE_TITLES[pathname] ?? 'Admin'}
              </h1>
              {activeRun && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1 font-mono text-[11px] font-semibold text-slate-700 shadow-xs">
                  <AppIcon name="clock" className="h-3.5 w-3.5 text-orange-600" />
                  {activeRun.run_id}
                  {activeRun.seconds_per_minute ? ` · ${activeRun.seconds_per_minute}s/m` : ''}
                  {activeRun.status === 'RUNNING' && (
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  )}
                </span>
              )}
            </div>

            <label className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3.5 py-2 text-[12px] font-medium text-slate-700 shadow-xs">
              <AppIcon name="calendar" className="h-3.5 w-3.5 text-slate-500" />
              <select
                value={runFilter}
                onChange={(e) => setRunFilter(e.target.value)}
                aria-label="Run"
                className="bg-transparent font-semibold text-slate-950 focus:outline-none"
              >
                <option value="">All runs ({runs.length})</option>
                {runs.map((r) => (
                  <option key={r.run_id} value={r.run_id}>
                    {r.run_id} · {r.status}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <ToastBanner
            message={toast?.message ?? null}
            tone={toast?.tone ?? 'error'}
            onDismiss={() => setToast(null)}
          />

          {children}
        </main>

        <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} items={commandItems} />
      </div>
    </AdminContext.Provider>
  );
}

export function useAdminData(): AdminContextValue {
  const ctx = useContext(AdminContext);
  if (!ctx) throw new Error('useAdminData must be used inside AdminDataProvider');
  return ctx;
}
