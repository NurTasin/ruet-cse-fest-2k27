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
  type AdminFreezeRow,
  type BankCaseListItem,
  type BankDocument,
  type BankNotice,
  type RunSummary,
} from '@/api/client';
import { useAutoRefresh } from '@/hooks/useAutoRefresh';
import { useAuth } from './AuthProvider';
import { AppIcon } from '../ui/AppIcon';
import { CommandPalette, type CommandItem } from '../ui/CommandPalette';
import { ToastBanner } from '../ui/ToastBanner';
import { TopNav } from '../ui/TopNav';

interface BankContextValue {
  bankId: string;
  runs: RunSummary[];
  runFilter: string;
  setRunFilter: (r: string) => void;
  cases: BankCaseListItem[];
  freezes: AdminFreezeRow[];
  notices: BankNotice[];
  documents: BankDocument[];
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  initialLoading: boolean;
  refresh: () => Promise<void>;
  addNotice: (body: string) => Promise<void>;
  updateNotice: (id: number, body: string) => Promise<void>;
  deleteNotice: (id: number) => Promise<void>;
  showToast: (message: string, tone: 'error' | 'success') => void;
}

const BankContext = createContext<BankContextValue | null>(null);

function resolveBankTitle(pathname: string): string {
  if (pathname.startsWith('/bank/cases/')) return 'Case';
  if (pathname.startsWith('/bank/cases')) return 'Cases';
  if (pathname.startsWith('/bank/freezes')) return 'Freezes';
  if (pathname.startsWith('/bank/notices')) return 'Notices';
  if (pathname.startsWith('/bank/documents')) return 'Documents';
  return 'Overview';
}

export function BankDataProvider({ children }: { children: ReactNode }) {
  const { user, checked, logout } = useAuth();
  const router = useRouter();
  const pathname = usePathname() || '/bank';
  const bankId = user?.bank_id ?? 'BCB';

  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [runFilter, setRunFilter] = useState('');
  const [cases, setCases] = useState<BankCaseListItem[]>([]);
  const [freezes, setFreezes] = useState<AdminFreezeRow[]>([]);
  const [notices, setNotices] = useState<BankNotice[]>([]);
  const [documents, setDocuments] = useState<BankDocument[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [syncDegraded, setSyncDegraded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [toast, setToast] = useState<{ message: string; tone: 'error' | 'success' } | null>(null);

  useEffect(() => {
    if (!checked) return;
    if (!user) router.replace('/login');
    else if (user.role !== 'BANK') router.replace('/admin');
  }, [checked, user, router]);

  const loadAll = useCallback(async () => {
    if (!user || user.role !== 'BANK') return;
    setRefreshing(true);
    try {
      const runQs = runFilter ? `?run_id=${encodeURIComponent(runFilter)}` : '';
      const [runsRes, casesRes, freezesRes, noticesRes, docsRes] = await Promise.allSettled([
        apiFetch<{ runs: RunSummary[] }>('/api/bank/runs'),
        apiFetch<{ cases: BankCaseListItem[] }>(`/api/bank/cases${runQs}`),
        apiFetch<{ freezes: AdminFreezeRow[] }>(`/api/bank/freezes${runQs}`),
        apiFetch<{ notices: BankNotice[] }>('/api/bank/notices'),
        apiFetch<{ documents: BankDocument[] }>(`/api/bank/documents${runQs}`),
      ]);

      if (runsRes.status === 'fulfilled') setRuns(runsRes.value.runs);
      if (casesRes.status === 'fulfilled') setCases(casesRes.value.cases);
      if (freezesRes.status === 'fulfilled') setFreezes(freezesRes.value.freezes);
      if (noticesRes.status === 'fulfilled') setNotices(noticesRes.value.notices);
      if (docsRes.status === 'fulfilled') setDocuments(docsRes.value.documents);
      setLastSyncedAt(new Date().toLocaleTimeString('en-GB', { hour12: false }));

      const firstErr = [runsRes, casesRes, freezesRes, noticesRes, docsRes].find(
        (r) => r.status === 'rejected',
      );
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
  }, [user, runFilter]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useAutoRefresh(loadAll, autoRefresh && Boolean(user && user.role === 'BANK'), 4000);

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

  const showToast = useCallback((message: string, tone: 'error' | 'success') => {
    setToast({ message, tone });
  }, []);

  const addNotice = useCallback(
    async (body: string) => {
      try {
        await apiFetch('/api/bank/notices', { method: 'POST', body: JSON.stringify({ body }) });
        showToast('Notice saved', 'success');
        await loadAll();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Save failed', 'error');
      }
    },
    [loadAll, showToast],
  );

  const updateNotice = useCallback(
    async (id: number, body: string) => {
      try {
        await apiFetch(`/api/bank/notices/${id}`, { method: 'PUT', body: JSON.stringify({ body }) });
        showToast('Notice updated', 'success');
        await loadAll();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Update failed', 'error');
      }
    },
    [loadAll, showToast],
  );

  const deleteNotice = useCallback(
    async (id: number) => {
      try {
        await apiFetch(`/api/bank/notices/${id}`, { method: 'DELETE' });
        showToast('Notice removed', 'success');
        await loadAll();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Delete failed', 'error');
      }
    },
    [loadAll, showToast],
  );

  const alertCount = freezes.filter(
    (f) => f.status === 'UNDER_REVIEW' || f.status === 'REJECTED' || f.status === 'LAPSED',
  ).length;
  const activeRun = runs.find((r) => r.run_id === runFilter) ?? runs.find((r) => r.status === 'RUNNING');

  const commandItems = useMemo<CommandItem[]>(() => {
    const items: CommandItem[] = [
      { id: 'b-ov', label: 'Overview', group: 'Page', href: '/bank', icon: 'chartUp' },
      { id: 'b-cases', label: 'Cases', group: 'Page', href: '/bank/cases', icon: 'doc' },
      { id: 'b-freezes', label: 'Freezes', group: 'Page', href: '/bank/freezes', icon: 'shield' },
      { id: 'b-notices', label: 'Notices', group: 'Page', href: '/bank/notices', icon: 'bell' },
      { id: 'b-docs', label: 'Documents', group: 'Page', href: '/bank/documents', icon: 'book' },
    ];
    for (const c of cases.slice(0, 10)) {
      items.push({
        id: `case-${c.id}`,
        label: `${c.run_id}/${c.case_id}`,
        group: 'Case',
        meta: c.outcome ?? c.status,
        href: `/bank/cases/${encodeURIComponent(c.id)}`,
        icon: 'graph',
      });
    }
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
    return items;
  }, [cases, runs]);

  if (!checked || !user || user.role !== 'BANK') {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm font-medium text-slate-600">
        Loading
      </div>
    );
  }

  return (
    <BankContext.Provider
      value={{
        bankId,
        runs,
        runFilter,
        setRunFilter,
        cases,
        freezes,
        notices,
        documents,
        searchQuery,
        setSearchQuery,
        initialLoading,
        refresh: loadAll,
        addNotice,
        updateNotice,
        deleteNotice,
        showToast,
      }}
    >
      <div className="min-h-screen overflow-x-hidden pb-12">
        <TopNav
          tabs={[
            { href: '/bank', label: 'Overview', exact: true },
            { href: '/bank/cases', label: 'Cases', badge: cases.length || undefined },
            { href: '/bank/freezes', label: 'Freezes', badge: alertCount || undefined },
            { href: '/bank/notices', label: 'Notices', badge: notices.length || undefined },
            { href: '/bank/documents', label: 'Docs' },
          ]}
          roleLabel={bankId}
          email={user.email}
          bankId={bankId}
          alertCount={alertCount}
          alertHref="/bank/freezes"
          onSearchClick={() => setPaletteOpen(true)}
          autoRefresh={autoRefresh}
          lastSyncedAt={lastSyncedAt}
          syncDegraded={syncDegraded}
          onToggleAutoRefresh={() => setAutoRefresh((v) => !v)}
          onManualRefresh={() => void loadAll()}
          refreshing={refreshing}
          onLogout={() => void logout()}
        />

        <main className="mx-auto max-w-[1440px] px-4 pt-7 sm:px-6 lg:px-8">
          <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <h1 className="text-[32px] font-semibold leading-none tracking-[-0.03em] text-slate-950">
                {resolveBankTitle(pathname)}
              </h1>
              {activeRun && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1 font-mono text-[11px] font-semibold text-slate-700 shadow-xs">
                  <AppIcon name="clock" className="h-3.5 w-3.5 text-orange-600" />
                  {activeRun.run_id}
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
    </BankContext.Provider>
  );
}

export function useBankData(): BankContextValue {
  const ctx = useContext(BankContext);
  if (!ctx) throw new Error('useBankData must be used inside BankDataProvider');
  return ctx;
}
