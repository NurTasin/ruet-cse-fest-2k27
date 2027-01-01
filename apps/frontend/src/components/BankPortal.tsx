import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bell,
  BookOpen,
  FileWarning,
  Link2,
  LogOut,
  Plus,
  RefreshCw,
  Shield,
  Trash2,
} from 'lucide-react';
import {
  apiFetch,
  type BankCaseListItem,
  type CaseDetailResponse,
  type PortalUser,
} from '../api/client.ts';
import { MoneyMap } from './MoneyMap.tsx';

interface Props {
  user: PortalUser;
  onLogout: () => void;
}

type Tab = 'CASES' | 'NOTICES' | 'DOCUMENTS';

export function BankPortal({ user, onLogout }: Props) {
  const [tab, setTab] = useState<Tab>('CASES');
  const [cases, setCases] = useState<BankCaseListItem[]>([]);
  const [selectedCase, setSelectedCase] = useState<CaseDetailResponse | null>(null);
  const [notices, setNotices] = useState<Array<{ id: number; body: string; updated_at: string }>>([]);
  const [newNotice, setNewNotice] = useState('');
  const [editingNoticeId, setEditingNoticeId] = useState<number | null>(null);
  const [editingBody, setEditingBody] = useState('');
  const [documents, setDocuments] = useState<Array<{
    doc_id: string;
    issuer: string;
    title: string;
    effective: string;
    superseded: boolean;
    withdrawn_at: string | null;
    topic: string;
    body_text: string | null;
  }>>([]);
  const [selectedDoc, setSelectedDoc] = useState<string | null>(null);
  const [docSearch, setDocSearch] = useState('');
  const [correctionText, setCorrectionText] = useState('');
  const [correctionSaved, setCorrectionSaved] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [casesRes, noticesRes, docsRes] = await Promise.all([
        apiFetch<{ cases: BankCaseListItem[] }>('/api/bank/cases'),
        apiFetch<{ notices: typeof notices }>('/api/bank/notices'),
        apiFetch<{ documents: typeof documents }>('/api/bank/documents'),
      ]);
      setCases(casesRes.cases);
      setNotices(noticesRes.notices);
      setDocuments(docsRes.documents);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const openCaseDetail = async (item: BankCaseListItem) => {
    const detail = await apiFetch<CaseDetailResponse>(
      `/api/bank/cases/${encodeURIComponent(item.id)}`,
    );
    setSelectedCase(detail);
    setCorrectionSaved(null);
    setCorrectionText('');
  };

  const handleAddNotice = async (e: FormEvent) => {
    e.preventDefault();
    if (!newNotice.trim()) return;
    await apiFetch('/api/bank/notices', {
      method: 'POST',
      body: JSON.stringify({ body: newNotice }),
    });
    setNewNotice('');
    await loadAll();
  };

  const handleSaveNoticeEdit = async (id: number) => {
    if (!editingBody.trim()) return;
    await apiFetch(`/api/bank/notices/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ body: editingBody }),
    });
    setEditingNoticeId(null);
    await loadAll();
  };

  const handleDeleteNotice = async (id: number) => {
    await apiFetch(`/api/bank/notices/${id}`, { method: 'DELETE' });
    await loadAll();
  };

  const handleSubmitCorrection = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedCase || !correctionText.trim()) return;
    await apiFetch(`/api/bank/cases/${encodeURIComponent(selectedCase.case.id)}/correction`, {
      method: 'POST',
      body: JSON.stringify({ marked_wrong: true, why: correctionText }),
    });
    setCorrectionText('');
    setCorrectionSaved('Correction saved. The AI will read it in future similar cases.');
    const refreshed = await apiFetch<CaseDetailResponse>(
      `/api/bank/cases/${encodeURIComponent(selectedCase.case.id)}`,
    );
    setSelectedCase(refreshed);
  };

  const filteredDocs = documents.filter(
    (d) =>
      d.doc_id.toLowerCase().includes(docSearch.toLowerCase()) ||
      (d.title ?? '').toLowerCase().includes(docSearch.toLowerCase()) ||
      (d.topic ?? '').toLowerCase().includes(docSearch.toLowerCase()),
  );

  const activeDoc = filteredDocs.find((d) => d.doc_id === selectedDoc) ?? null;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/70 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-3">
            <span className="rounded-lg bg-sky-500/15 px-2.5 py-1 text-xs font-bold text-sky-400">
              {user.bank_id}
            </span>
            <div>
              <h1 className="text-lg font-bold text-white">Bank Fraud Desk Portal</h1>
              <p className="text-xs text-slate-400">{user.email}</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <button
              onClick={() => void loadAll()}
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
        <div className="mb-6 flex gap-2">
          {([
            ['CASES', 'Cases & Freezes', Shield],
            ['NOTICES', `Bank Notices (${notices.length})`, Bell],
            ['DOCUMENTS', `Governing Docs (${documents.length})`, BookOpen],
          ] as const).map(([key, label, Icon]) => (
            <button
              key={key}
              onClick={() => {
                setTab(key);
                if (key !== 'CASES') setSelectedCase(null);
              }}
              className={`flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition ${
                tab === key ? 'bg-sky-500 text-slate-950' : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Icon className="h-4 w-4" /> {label}
            </button>
          ))}
        </div>

        {tab === 'CASES' && !selectedCase && (
          <div className="space-y-3">
            {cases.length === 0 ? (
              <div className="rounded-xl border border-slate-800 bg-slate-900 p-8 text-center text-sm text-slate-400">
                No cases involving {user.bank_id} yet.
              </div>
            ) : (
              cases.map((c) => (
                <button
                  key={c.id}
                  onClick={() => void openCaseDetail(c)}
                  className="block w-full rounded-xl border border-slate-800 bg-slate-900 p-4 text-left transition hover:border-sky-500/60"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-bold text-white">{c.run_id}/{c.case_id}</span>
                      <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px] font-semibold text-slate-200">{c.status}</span>
                      {c.outcome && (
                        <span className="rounded bg-emerald-500/20 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                          {c.outcome}
                        </span>
                      )}
                      {(c.urgency === 'HIGH' || c.urgency === 'CRITICAL') && (
                        <span className="flex items-center gap-1 rounded bg-rose-500/20 px-2 py-0.5 text-[11px] font-semibold text-rose-300">
                          <AlertTriangle className="h-3 w-3" /> {c.urgency}
                        </span>
                      )}
                      {c.is_cross_bank && (
                        <span className="rounded bg-amber-500/20 px-2 py-0.5 text-[11px] font-semibold text-amber-300">
                          Cross-bank ({c.other_banks.join(', ')})
                        </span>
                      )}
                    </div>
                    <span className="font-mono text-xs text-slate-400">LLM Cost: ${c.llm_cost.toFixed(6)}</span>
                  </div>
                  {c.uncertainty_notes && (
                    <p className="mt-2 text-xs text-amber-300/90">Uncertainty: {c.uncertainty_notes}</p>
                  )}
                </button>
              ))
            )}
          </div>
        )}

        {tab === 'CASES' && selectedCase && (
          <div className="space-y-6">
            <button
              onClick={() => setSelectedCase(null)}
              className="flex items-center gap-1.5 text-xs font-medium text-sky-400 hover:text-sky-300"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Back to cases
            </button>

            <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-mono text-xl font-bold text-white">
                    {selectedCase.case.run_id}/{selectedCase.case.case_id}
                  </h2>
                  <p className="mt-1 text-xs text-slate-400">
                    Status: {selectedCase.case.status} · Outcome: {selectedCase.case.outcome ?? 'In progress'} · Urgency: {selectedCase.case.urgency}
                  </p>
                </div>
                <div className="rounded-lg bg-slate-950 px-3 py-2 text-right">
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">Estimated LLM Cost</div>
                  <div className="font-mono text-base font-bold text-amber-400">
                    ${selectedCase.case.llm_cost.toFixed(6)}
                  </div>
                </div>
              </div>

              {selectedCase.case.is_cross_bank && (
                <div className="mt-4 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
                  <strong>Cross-bank visibility notice:</strong> {selectedCase.case.cross_bank_reason}
                  {selectedCase.case.connected_banks_summary.length > 0 && (
                    <div className="mt-1 text-amber-300/90">
                      Connected freezes at other banks:{' '}
                      {selectedCase.case.connected_banks_summary
                        .map((f) => `${f.bank} (${f.amount.toLocaleString()} Tk · ${f.status})`)
                        .join(', ')}
                    </div>
                  )}
                </div>
              )}

              {selectedCase.case.linked_case_ids.length > 0 && (
                <div className="mt-3 flex items-center gap-2 text-xs text-sky-300">
                  <Link2 className="h-4 w-4" />
                  Linked cases (shared suspect account): {selectedCase.case.linked_case_ids.join(', ')}
                </div>
              )}
            </div>

            <MoneyMap data={selectedCase.money_map} />

            <div className="grid gap-6 lg:grid-cols-3">
              <div className="lg:col-span-2 rounded-xl border border-slate-800 bg-slate-900 p-5">
                <h3 className="mb-4 text-sm font-semibold text-white">Step-by-Step Decision Timeline</h3>
                <div className="space-y-3">
                  {selectedCase.steps.map((s) => (
                    <div key={s.seq} className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] text-slate-300">
                            #{s.seq}
                          </span>
                          <span className="font-semibold text-white">{s.kind}</span>
                          {s.tool && <span className="font-mono text-sky-400">{s.tool}</span>}
                        </div>
                        <div className="flex items-center gap-2 font-mono text-[11px] text-slate-400">
                          {s.city_ts && <span>City: {s.city_ts}</span>}
                          <span className="text-emerald-400">{s.result ?? ''}</span>
                        </div>
                      </div>
                      {s.reasoning && <p className="mt-2 text-slate-300">{s.reasoning}</p>}
                      {(s.document_ids.length > 0 || s.evidence_ids.length > 0) && (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {s.document_ids.map((d) => (
                            <span key={d} className="rounded bg-indigo-500/20 px-2 py-0.5 font-mono text-[10px] text-indigo-300">
                              doc:{d}
                            </span>
                          ))}
                          {s.evidence_ids.map((ev) => (
                            <span key={ev} className="rounded bg-cyan-500/20 px-2 py-0.5 font-mono text-[10px] text-cyan-300">
                              ev:{ev}
                            </span>
                          ))}
                        </div>
                      )}
                      {s.uncertainty && (
                        <p className="mt-2 flex items-center gap-1 text-amber-300">
                          <FileWarning className="h-3.5 w-3.5 shrink-0" /> {s.uncertainty}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-4">
                <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
                  <h3 className="mb-3 text-sm font-semibold text-white">Your Bank&apos;s Freezes</h3>
                  {selectedCase.freezes.length === 0 ? (
                    <p className="text-xs text-slate-400">No freezes recorded at {user.bank_id}.</p>
                  ) : (
                    <div className="space-y-2 text-xs">
                      {selectedCase.freezes.map((f) => (
                        <div key={f.id} className="rounded-lg bg-slate-950 p-2.5">
                          <div className="flex justify-between">
                            <span className="font-mono font-bold text-white">{f.account_id}</span>
                            <span className="text-emerald-400">{f.amount.toLocaleString()} Tk</span>
                          </div>
                          <div className="mt-1 text-slate-400">
                            {f.status} · {f.kind ?? 'PENDING'} · basis: {f.basis ?? '-'}
                          </div>
                          {f.reject_reason && <div className="mt-1 text-rose-400">Rejected: {f.reject_reason}</div>}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
                  <h3 className="mb-2 text-sm font-semibold text-white">Officer Correction</h3>
                  <p className="mb-3 text-[11px] text-slate-400">
                    Mark this decision as wrong and explain why. Future similar cases inject this lesson into the AI prompt.
                  </p>
                  <form onSubmit={handleSubmitCorrection} className="space-y-2">
                    <textarea
                      rows={3}
                      value={correctionText}
                      onChange={(e) => setCorrectionText(e.target.value)}
                      placeholder="Explain what should have been done differently..."
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="w-full rounded-lg bg-amber-500 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400"
                    >
                      Save Correction
                    </button>
                  </form>
                  {correctionSaved && <p className="mt-2 text-xs text-emerald-400">{correctionSaved}</p>}
                  {selectedCase.corrections.length > 0 && (
                    <div className="mt-3 space-y-2 border-t border-slate-800 pt-3 text-xs">
                      {selectedCase.corrections.map((c) => (
                        <div key={c.id} className="rounded bg-slate-950 p-2">
                          <div className="text-[10px] text-slate-500">{c.officer} · {c.at}</div>
                          <p className="mt-0.5 text-slate-200">{c.why}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {tab === 'NOTICES' && (
          <div className="space-y-4">
            <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
              <h2 className="text-sm font-semibold text-white">Bank Notices (Live AI Context)</h2>
              <p className="mt-1 text-xs text-slate-400">
                Notices help the AI answer customer questions (e.g. branch hours). Changes take effect on the very next AI answer with no deploy. Notices can <strong>never</strong> authorize a freeze.
              </p>
              <form onSubmit={handleAddNotice} className="mt-4 flex gap-2">
                <input
                  value={newNotice}
                  onChange={(e) => setNewNotice(e.target.value)}
                  placeholder='e.g. "On Thursday our branches close at 2 PM."'
                  className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                />
                <button
                  type="submit"
                  className="flex items-center gap-1 rounded-lg bg-sky-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-sky-400"
                >
                  <Plus className="h-4 w-4" /> Add Notice
                </button>
              </form>
            </div>

            <div className="space-y-2">
              {notices.map((n) => (
                <div key={n.id} className="rounded-xl border border-slate-800 bg-slate-900 p-4">
                  {editingNoticeId === n.id ? (
                    <div className="flex gap-2">
                      <input
                        value={editingBody}
                        onChange={(e) => setEditingBody(e.target.value)}
                        className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-white"
                      />
                      <button
                        onClick={() => void handleSaveNoticeEdit(n.id)}
                        className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white"
                      >
                        Save
                      </button>
                      <button
                        onClick={() => setEditingNoticeId(null)}
                        className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs text-slate-300"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <p className="text-sm text-white">{n.body}</p>
                        <p className="mt-1 text-[11px] text-slate-500">Updated: {n.updated_at}</p>
                      </div>
                      <div className="flex gap-2">
                        <button
                          onClick={() => {
                            setEditingNoticeId(n.id);
                            setEditingBody(n.body);
                          }}
                          className="rounded-lg border border-slate-700 px-3 py-1 text-xs text-slate-300 hover:bg-slate-800"
                        >
                          Replace
                        </button>
                        <button
                          onClick={() => void handleDeleteNotice(n.id)}
                          className="rounded-lg border border-rose-500/40 px-2.5 py-1 text-xs text-rose-300 hover:bg-rose-500/10"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'DOCUMENTS' && (
          <div className="grid gap-4 lg:grid-cols-3">
            <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
              <input
                value={docSearch}
                onChange={(e) => setDocSearch(e.target.value)}
                placeholder="Search docs (id, title, topic)..."
                className="mb-3 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              />
              <div className="max-h-[520px] space-y-1.5 overflow-y-auto">
                {filteredDocs.map((d) => (
                  <button
                    key={d.doc_id}
                    onClick={() => setSelectedDoc(d.doc_id)}
                    className={`block w-full rounded-lg border p-2.5 text-left text-xs transition ${
                      selectedDoc === d.doc_id
                        ? 'border-sky-500 bg-sky-500/10'
                        : 'border-slate-800 bg-slate-950 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-bold text-white">{d.doc_id}</span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          d.withdrawn_at || d.superseded
                            ? 'bg-rose-500/20 text-rose-300'
                            : 'bg-emerald-500/20 text-emerald-300'
                        }`}
                      >
                        {d.withdrawn_at ? 'WITHDRAWN' : d.superseded ? 'SUPERSEDED' : 'ACTIVE'}
                      </span>
                    </div>
                    <div className="mt-1 truncate text-slate-300">{d.title}</div>
                  </button>
                ))}
              </div>
            </div>

            <div className="lg:col-span-2 rounded-xl border border-slate-800 bg-slate-900 p-5">
              {activeDoc ? (
                <div>
                  <div className="mb-3 border-b border-slate-800 pb-3">
                    <div className="font-mono text-xs text-sky-400">{activeDoc.doc_id} · {activeDoc.issuer} · {activeDoc.topic}</div>
                    <h3 className="mt-1 text-lg font-bold text-white">{activeDoc.title}</h3>
                    <div className="mt-1 text-xs text-slate-400">Effective: {activeDoc.effective}</div>
                  </div>
                  <pre className="max-h-[460px] overflow-y-auto whitespace-pre-wrap rounded-lg bg-slate-950 p-4 text-xs leading-relaxed text-slate-300">
                    {activeDoc.body_text || 'No embedded text available.'}
                  </pre>
                </div>
              ) : (
                <div className="py-20 text-center text-sm text-slate-400">
                  Select a document on the left to read (read-only).
                </div>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
