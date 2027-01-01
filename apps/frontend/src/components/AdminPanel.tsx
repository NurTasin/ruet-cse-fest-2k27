import { useCallback, useEffect, useState } from 'react';
import { Activity, Building2, DollarSign, LogOut, RefreshCw, ShieldCheck, ShieldOff } from 'lucide-react';
import { apiFetch, type BankSummary, type PortalUser } from '../api/client.ts';

interface Props {
  user: PortalUser;
  onLogout: () => void;
}

type Tab = 'BANKS' | 'ACTIVITY' | 'COSTS';

export function AdminPanel({ user, onLogout }: Props) {
  const [tab, setTab] = useState<Tab>('BANKS');
  const [banks, setBanks] = useState<BankSummary[]>([]);
  const [runs, setRuns] = useState<Array<{ run_id: string; status: string }>>([]);
  const [runFilter, setRunFilter] = useState('');
  const [onlyFailures, setOnlyFailures] = useState(false);
  const [activity, setActivity] = useState<{
    cases: Array<Record<string, unknown>>;
    freezes: Array<Record<string, unknown>>;
    steps: Array<Record<string, unknown>>;
    events: Array<Record<string, unknown>>;
  }>({ cases: [], freezes: [], steps: [], events: [] });
  const [costs, setCosts] = useState<{
    total_llm_cost: number;
    case_count: number;
    cases: Array<{ run_id: string; case_id: string; status: string; outcome: string | null; banks: string[]; llm_cost: number }>;
  }>({ total_llm_cost: 0, case_count: 0, cases: [] });
  const [loading, setLoading] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [banksRes, runsRes] = await Promise.all([
        apiFetch<{ banks: BankSummary[] }>('/api/admin/banks'),
        apiFetch<{ runs: Array<{ run_id: string; status: string }> }>('/api/admin/runs'),
      ]);
      setBanks(banksRes.banks);
      setRuns(runsRes.runs);

      const qs = new URLSearchParams();
      if (runFilter) qs.set('run_id', runFilter);
      if (onlyFailures) qs.set('only_failures', 'true');
      const [actRes, costRes] = await Promise.all([
        apiFetch<typeof activity>(`/api/admin/activity?${qs.toString()}`),
        apiFetch<typeof costs>(`/api/admin/costs${runFilter ? `?run_id=${encodeURIComponent(runFilter)}` : ''}`),
      ]);
      setActivity(actRes);
      setCosts(costRes);
    } finally {
      setLoading(false);
    }
  }, [runFilter, onlyFailures]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleBankAction = async (bankId: string, action: 'approve' | 'suspend') => {
    await apiFetch(`/api/admin/banks/${bankId}/${action}`, { method: 'POST' });
    await loadData();
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/70 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-3">
            <span className="rounded-lg bg-amber-500/15 px-2.5 py-1 text-xs font-bold text-amber-400">ADMIN</span>
            <div>
              <h1 className="text-lg font-bold text-white">Golden Hour Control Center</h1>
              <p className="text-xs text-slate-400">{user.email}</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <button
              onClick={() => void loadData()}
              className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium hover:bg-slate-700"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
            </button>
            <button
              onClick={onLogout}
              className="flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
            >
              <LogOut className="h-3.5 w-3.5" /> Sign Out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-6 py-6">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div className="flex gap-2">
            {([
              ['BANKS', 'Banks', Building2],
              ['ACTIVITY', 'Activity & Failures', Activity],
              ['COSTS', 'LLM Costs', DollarSign],
            ] as const).map(([key, label, Icon]) => (
              <button
                key={key}
                onClick={() => setTab(key)}
                className={`flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition ${
                  tab === key
                    ? 'bg-amber-500 text-slate-950'
                    : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
                }`}
              >
                <Icon className="h-4 w-4" /> {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-3">
            <select
              value={runFilter}
              onChange={(e) => setRunFilter(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white"
            >
              <option value="">All Runs</option>
              {runs.map((r) => (
                <option key={r.run_id} value={r.run_id}>
                  {r.run_id} ({r.status})
                </option>
              ))}
            </select>
            {tab === 'ACTIVITY' && (
              <label className="flex items-center gap-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={onlyFailures}
                  onChange={(e) => setOnlyFailures(e.target.checked)}
                  className="rounded border-slate-700 bg-slate-900"
                />
                Failures & Rejected Freezes only
              </label>
            )}
          </div>
        </div>

        {tab === 'BANKS' && (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {banks.map((b) => (
              <div key={b.bank_id} className="rounded-xl border border-slate-800 bg-slate-900 p-5">
                <div className="mb-3 flex items-start justify-between">
                  <div>
                    <h2 className="text-base font-bold text-white">{b.bank_id}</h2>
                    <p className="text-xs text-slate-400">{b.name}</p>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      b.suspended
                        ? 'bg-rose-500/20 text-rose-300'
                        : b.approved
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-amber-500/20 text-amber-300'
                    }`}
                  >
                    {b.suspended ? 'SUSPENDED' : b.approved ? 'APPROVED' : 'PENDING'}
                  </span>
                </div>

                <div className="mb-4 grid grid-cols-3 gap-2 rounded-lg bg-slate-950/70 p-3 text-center text-xs">
                  <div>
                    <div className="text-slate-500">Activity</div>
                    <div className="font-bold text-white">{b.activity_count}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Freezes</div>
                    <div className="font-bold text-emerald-400">{b.freeze_stats.active}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Rejected</div>
                    <div className="font-bold text-rose-400">{b.freeze_stats.rejected}</div>
                  </div>
                </div>

                <div className="mb-4 text-xs text-slate-400">
                  <div>Connected in run: <span className={b.connected ? 'text-emerald-400' : 'text-slate-500'}>{b.connected ? 'YES' : 'NO'}</span></div>
                  <div>Officer accounts: {b.users.length}</div>
                </div>

                <div className="flex gap-2">
                  <button
                    onClick={() => void handleBankAction(b.bank_id, 'approve')}
                    className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-emerald-600/90 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" /> Approve
                  </button>
                  <button
                    onClick={() => void handleBankAction(b.bank_id, 'suspend')}
                    className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-rose-600/80 py-1.5 text-xs font-semibold text-white hover:bg-rose-500"
                  >
                    <ShieldOff className="h-3.5 w-3.5" /> Suspend
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === 'ACTIVITY' && (
          <div className="space-y-6">
            <section className="rounded-xl border border-slate-800 bg-slate-900 p-4">
              <h3 className="mb-3 text-sm font-semibold text-white">Freezes ({activity.freezes.length})</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-800 text-slate-400">
                    <tr>
                      <th className="py-2 pr-3">Run / Case</th>
                      <th className="py-2 pr-3">Bank / Account</th>
                      <th className="py-2 pr-3">Amount</th>
                      <th className="py-2 pr-3">Basis</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2">Reject Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activity.freezes.map((f, idx) => (
                      <tr key={idx} className="border-b border-slate-800/50">
                        <td className="py-2 pr-3 font-mono">{String(f.run_id)}/{String(f.case_id)}</td>
                        <td className="py-2 pr-3">{String(f.bank)} · {String(f.account_id)}</td>
                        <td className="py-2 pr-3">{Number(f.amount).toLocaleString()} Tk</td>
                        <td className="py-2 pr-3 font-mono text-slate-300">{String(f.basis ?? '-')}</td>
                        <td className="py-2 pr-3">
                          <span className={`rounded px-2 py-0.5 font-semibold ${
                            f.status === 'ACTIVE' ? 'bg-emerald-500/20 text-emerald-300' :
                            f.status === 'REJECTED' || f.status === 'LAPSED' ? 'bg-rose-500/20 text-rose-300' :
                            'bg-amber-500/20 text-amber-300'
                          }`}>{String(f.status)}</span>
                        </td>
                        <td className="py-2 text-rose-300">{String(f.reject_reason ?? '')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="rounded-xl border border-slate-800 bg-slate-900 p-4">
              <h3 className="mb-3 text-sm font-semibold text-white">Recent Case Steps ({activity.steps.length})</h3>
              <div className="space-y-2 max-h-[420px] overflow-y-auto">
                {activity.steps.map((s, idx) => (
                  <div key={idx} className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-amber-400">{String(s.run_id)}/{String(s.case_id)}#{String(s.seq)}</span>
                        <span className="font-semibold text-white">{String(s.kind)}</span>
                        {s.tool ? <span className="text-slate-400">({String(s.tool)})</span> : null}
                      </div>
                      <span className="font-mono text-slate-400">{String(s.result ?? '')}</span>
                    </div>
                    {s.reasoning ? <p className="mt-1 text-slate-300">{String(s.reasoning)}</p> : null}
                    {s.uncertainty ? <p className="mt-1 text-amber-300">Uncertainty: {String(s.uncertainty)}</p> : null}
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {tab === 'COSTS' && (
          <div className="space-y-6">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
                <div className="text-xs text-slate-400">Total Estimated LLM Cost</div>
                <div className="mt-1 text-3xl font-bold text-amber-400">
                  ${costs.total_llm_cost.toFixed(6)}
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
                <div className="text-xs text-slate-400">Cases Tracked</div>
                <div className="mt-1 text-3xl font-bold text-white">{costs.case_count}</div>
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-900 p-4 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-800 text-slate-400">
                  <tr>
                    <th className="py-2 pr-3">Run / Case</th>
                    <th className="py-2 pr-3">Banks</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 pr-3">Outcome</th>
                    <th className="py-2 text-right">LLM Cost (USD)</th>
                  </tr>
                </thead>
                <tbody>
                  {costs.cases.map((c) => (
                    <tr key={`${c.run_id}:${c.case_id}`} className="border-b border-slate-800/50">
                      <td className="py-2 pr-3 font-mono">{c.run_id}/{c.case_id}</td>
                      <td className="py-2 pr-3">{c.banks.join(', ')}</td>
                      <td className="py-2 pr-3">{c.status}</td>
                      <td className="py-2 pr-3">{c.outcome ?? '-'}</td>
                      <td className="py-2 text-right font-mono text-amber-300">${c.llm_cost.toFixed(6)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
