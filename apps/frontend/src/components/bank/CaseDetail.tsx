'use client';

import { useEffect, useState, type FormEvent } from 'react';
import type { BankDocument, CaseDetailResponse } from '@/api/client';
import {
  classifyStepPhase,
  downloadJsonFile,
  formatShortTime,
  formatTk,
  formatUsd,
  type StepPhase,
} from '@/lib/format';
import { MoneyMap } from '../MoneyMap';
import { AppIcon } from '../ui/AppIcon';
import { BankChip } from '../ui/BrandMark';
import { CopyButton } from '../ui/CopyButton';
import { MarkdownView } from '../ui/MarkdownView';
import { StatusPill } from '../ui/StatusPill';

interface Props {
  bankId: string;
  detail: CaseDetailResponse;
  documents: BankDocument[];
  onBack: () => void;
  onOpenLinkedCase: (caseId: string, runId: string) => void;
  onSaveCorrection: (caseId: string, why: string, markedWrong: boolean) => Promise<void>;
}

const PHASE_DOT: Record<StepPhase, string> = {
  Intake: 'bg-blue-500',
  Investigation: 'bg-indigo-500',
  Governance: 'bg-amber-500',
  Action: 'bg-teal-500',
  Outcome: 'bg-[#111111]',
};

function ReasoningText({ text }: { text: string }) {
  const segments = text.split(/(\[REDACTED_PHONE\]|\[REDACTED_FOREIGN_BALANCE\])/g);
  if (segments.length === 1) return <>{text}</>;
  return (
    <>
      {segments.map((part, i) => {
        if (part === '[REDACTED_PHONE]') {
          return (
            <span
              key={i}
              className="mx-0.5 inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-200"
            >
              <AppIcon name="lock" className="h-2.5 w-2.5" />
              PII Masked
            </span>
          );
        }
        if (part === '[REDACTED_FOREIGN_BALANCE]') {
          return (
            <span
              key={i}
              className="mx-0.5 inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-800 ring-1 ring-amber-200"
            >
              <AppIcon name="shield" className="h-2.5 w-2.5" />
              Redacted Balance
            </span>
          );
        }
        return <span key={i}>{part}</span>;
      })}
    </>
  );
}

export function CaseDetail({
  bankId,
  detail,
  documents,
  onBack,
  onOpenLinkedCase,
  onSaveCorrection,
}: Props) {
  const [phaseFilter, setPhaseFilter] = useState<'ALL' | StepPhase>('ALL');
  const [stepQuery, setStepQuery] = useState('');
  const [onlyUnsureSteps, setOnlyUnsureSteps] = useState(false);
  const [onlyErrorSteps, setOnlyErrorSteps] = useState(false);
  const [selectedRef, setSelectedRef] = useState<string | null>(null);
  const [openDocId, setOpenDocId] = useState<string | null>(null);
  const [highlightedEv, setHighlightedEv] = useState<string | null>(null);
  const [correctionText, setCorrectionText] = useState('');
  const [markedWrong, setMarkedWrong] = useState(true);
  const [savingCorr, setSavingCorr] = useState(false);

  const c = detail.case;
  const openDoc = openDocId ? documents.find((d) => d.doc_id === openDocId) ?? null : null;

  const piiMaskCount = [
    c.uncertainty_notes ?? '',
    ...detail.steps.map((s) => `${s.reasoning ?? ''} ${s.uncertainty ?? ''}`),
    ...detail.evidence.map((e) => e.summary ?? ''),
  ].reduce((sum, txt) => sum + (txt.match(/\[REDACTED_PHONE\]/g)?.length ?? 0), 0);

  useEffect(() => {
    if (!openDocId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenDocId(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openDocId]);

  const filteredSteps = detail.steps.filter((s) => {
    if (phaseFilter !== 'ALL' && classifyStepPhase(s.kind) !== phaseFilter) return false;
    if (onlyUnsureSteps && !s.uncertainty) return false;
    if (
      onlyErrorSteps &&
      !['TOOL_ERROR', 'LLM_ERROR', 'ERROR_TIMEOUT', 'FREEZE_LAPSED'].includes(s.kind.toUpperCase()) &&
      !['ERROR', 'REJECTED', 'BANK_TIMEOUT', 'LAPSED'].includes((s.result ?? '').toUpperCase())
    ) {
      return false;
    }
    if (selectedRef) {
      const hay = `${s.reasoning ?? ''} ${s.evidence_ids.join(' ')} ${s.tool ?? ''}`;
      if (!hay.includes(selectedRef)) return false;
    }
    const sq = stepQuery.trim().toLowerCase();
    if (sq) {
      const hay = `${s.kind} ${s.tool ?? ''} ${s.reasoning ?? ''} ${s.uncertainty ?? ''} ${s.document_ids.join(' ')} ${s.evidence_ids.join(' ')}`.toLowerCase();
      if (!hay.includes(sq)) return false;
    }
    return true;
  });

  const handleCorrectionSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!correctionText.trim()) return;
    setSavingCorr(true);
    try {
      await onSaveCorrection(c.id, correctionText.trim(), markedWrong);
      setCorrectionText('');
    } finally {
      setSavingCorr(false);
    }
  };

  const handleExportAdr = () => {
    downloadJsonFile(`adr-${c.run_id}-${c.case_id}.json`, {
      exported_at: new Date().toISOString(),
      viewer_bank: bankId,
      case: detail.case,
      steps: detail.steps,
      freezes: detail.freezes,
      evidence: detail.evidence,
      corrections: detail.corrections,
      money_map: detail.money_map,
    });
  };

  return (
    <div className="space-y-5">
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 rounded-full border border-black/[0.06] bg-white px-4 py-2 text-[12px] font-semibold text-[#111111] shadow-xs transition-colors hover:bg-[#F5F6F8]"
        >
          <AppIcon name="arrowLeft" className="h-3.5 w-3.5" /> Cases
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-4 py-2 text-[12px] font-semibold text-slate-800 shadow-xs transition-colors hover:bg-slate-50"
          >
            <AppIcon name="doc" className="h-3.5 w-3.5" /> Print
          </button>
          <button
            type="button"
            onClick={handleExportAdr}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] px-4 py-2 text-[12px] font-semibold text-white transition-colors hover:bg-[#262626]"
          >
            <AppIcon name="download" className="h-3.5 w-3.5" /> Export ADR
          </button>
        </div>
      </div>

      <section className="bento-card p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-mono text-[24px] font-semibold tracking-[-0.03em] text-slate-950">
                {c.run_id}/{c.case_id}
              </h2>
              <CopyButton value={c.id} label="case ID" />
              <StatusPill status={c.status} />
              {c.outcome && <StatusPill status={c.outcome} variant="solid" />}
              <StatusPill status={c.urgency} />
              {piiMaskCount > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800 ring-1 ring-emerald-200">
                  <AppIcon name="lock" className="h-3 w-3" />
                  {piiMaskCount} PII masked
                </span>
              )}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-3 font-mono text-[12px] text-slate-500">
              <span>{formatShortTime(c.opened_at)}</span>
              {c.closed_at && <span>→ {formatShortTime(c.closed_at)}</span>}
              <span className="tabular-nums">{detail.steps.length} steps</span>
              <span className="tabular-nums">{detail.evidence.length} ev</span>
            </div>
            {(c.own_victim_accounts.length > 0 || c.own_suspect_accounts.length > 0) && (
              <div className="mt-3 flex flex-wrap gap-1.5 text-[11px]">
                {c.own_victim_accounts.map((a) => (
                  <span key={a} className="rounded-full bg-blue-50 px-2.5 py-0.5 font-mono font-semibold text-blue-700">
                    victim:{a}
                  </span>
                ))}
                {c.own_suspect_accounts.map((a) => (
                  <span key={a} className="rounded-full bg-orange-50 px-2.5 py-0.5 font-mono font-semibold text-orange-700">
                    suspect:{a}
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-2xl bg-[#F5F6F8] px-4 py-3 text-right">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              LLM Cost
            </div>
            <div className="mt-0.5 font-mono text-[22px] font-semibold text-[#111111] tabular-nums">
              {formatUsd(c.llm_cost)}
            </div>
          </div>
        </div>

        {c.is_cross_bank && (
          <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50/80 p-3.5 text-[12px] text-amber-950">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold">
                <AppIcon name="shield" className="h-4 w-4 text-amber-600" />
                <span>Cross-bank scope</span>
                {c.cross_bank_reason && (
                  <span className="font-normal text-amber-900">· {c.cross_bank_reason}</span>
                )}
              </div>
              {c.connected_banks_summary.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {c.connected_banks_summary.map((cb, i) => (
                    <span
                      key={`${cb.bank}-${i}`}
                      className="inline-flex items-center gap-1.5 rounded-full bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 shadow-xs"
                    >
                      <BankChip bankId={cb.bank} />
                      <span className="font-mono tabular-nums">{formatTk(cb.amount)}</span>
                      <StatusPill status={cb.status} />
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {c.linked_case_ids.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-2xl border border-blue-200 bg-blue-50/70 px-4 py-2.5 text-[12px] text-blue-900">
            <AppIcon name="link" className="h-4 w-4 shrink-0 text-blue-600" />
            <span className="font-semibold">Linked</span>
            {c.linked_case_ids.map((lid) => {
              const accessible =
                !c.accessible_linked_case_ids || c.accessible_linked_case_ids.includes(lid);
              if (!accessible) {
                return (
                  <span
                    key={lid}
                    title="Cross-bank linked case restricted to participating bank(s)"
                    className="inline-flex items-center gap-1 rounded-full bg-white/70 px-2.5 py-0.5 font-mono text-[11px] font-medium text-slate-600 ring-1 ring-slate-200"
                  >
                    <AppIcon name="lock" className="h-2.5 w-2.5" />
                    {lid}
                  </span>
                );
              }
              return (
                <button
                  key={lid}
                  type="button"
                  onClick={() => onOpenLinkedCase(lid, c.run_id)}
                  className="rounded-full bg-white px-2.5 py-0.5 font-mono text-[11px] font-semibold text-blue-700 shadow-xs transition-colors hover:bg-blue-600 hover:text-white"
                >
                  {lid}
                </button>
              );
            })}
          </div>
        )}

        {c.uncertainty_notes && (
          <div className="mt-3 flex items-center gap-2 rounded-2xl border border-orange-200 bg-orange-50/80 px-4 py-2.5 text-[12px] text-orange-900">
            <AppIcon name="danger" className="h-4 w-4 shrink-0 text-orange-600" />
            <span><ReasoningText text={c.uncertainty_notes} /></span>
          </div>
        )}
      </section>

      <MoneyMap data={detail.money_map} selectedRef={selectedRef} onSelectRef={setSelectedRef} />

      <div className="grid gap-5 lg:grid-cols-12">
        <section className="bento-card min-w-0 p-6 lg:col-span-8">
          <div className="mb-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-[16px] font-semibold tracking-[-0.015em] text-slate-950">
                Timeline ({filteredSteps.length}/{detail.steps.length})
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="search"
                  value={stepQuery}
                  onChange={(e) => setStepQuery(e.target.value)}
                  placeholder="Search steps"
                  spellCheck={false}
                  aria-label="Search timeline steps"
                  className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-[11px] text-slate-900 placeholder:text-slate-500 focus:border-slate-900 focus:bg-white focus:outline-none"
                />
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={onlyUnsureSteps}
                    onChange={(e) => setOnlyUnsureSteps(e.target.checked)}
                    className="h-3 w-3 accent-amber-600"
                  />
                  Unsure
                </label>
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={onlyErrorSteps}
                    onChange={(e) => setOnlyErrorSteps(e.target.checked)}
                    className="h-3 w-3 accent-orange-600"
                  />
                  Errors
                </label>
                {(phaseFilter !== 'ALL' || onlyUnsureSteps || onlyErrorSteps || stepQuery.trim().length > 0 || selectedRef) && (
                  <button
                    type="button"
                    onClick={() => {
                      setPhaseFilter('ALL');
                      setOnlyUnsureSteps(false);
                      setOnlyErrorSteps(false);
                      setStepQuery('');
                      setSelectedRef(null);
                    }}
                    className="inline-flex items-center gap-1 rounded-full border border-orange-200 bg-orange-50 px-2.5 py-1 text-[11px] font-semibold text-orange-800 hover:bg-orange-100"
                  >
                    <AppIcon name="close" className="h-3 w-3" /> Clear
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-wrap gap-1 rounded-full bg-slate-100 p-1 w-fit">
              {(['ALL', 'Intake', 'Investigation', 'Governance', 'Action', 'Outcome'] as const).map(
                (p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setPhaseFilter(p)}
                    className={`rounded-full px-3 py-1 text-[11px] font-medium transition-colors ${
                      phaseFilter === p
                        ? 'bg-[#0F172A] text-white'
                        : 'text-slate-700 hover:text-slate-950'
                    }`}
                  >
                    {p === 'ALL' ? 'All' : p}
                  </button>
                ),
              )}
            </div>
          </div>

          {filteredSteps.length === 0 ? (
            <div className="py-12 text-center text-[13px] text-slate-500">
              No steps
              {selectedRef && (
                <button
                  type="button"
                  onClick={() => setSelectedRef(null)}
                  className="ml-2 font-semibold text-[#111111] underline"
                >
                  Clear
                </button>
              )}
            </div>
          ) : (
            <ol className="relative ml-2.5 space-y-4 border-l-2 border-slate-200/80 pl-5">
              {filteredSteps.map((s) => {
                const phase = classifyStepPhase(s.kind);
                return (
                  <li key={s.seq} className="relative">
                    <span
                      className={`absolute -left-[27px] top-4 h-3 w-3 rounded-full ring-4 ring-white ${PHASE_DOT[phase]}`}
                      aria-hidden="true"
                    />
                    <div className="rounded-2xl border border-black/[0.04] bg-[#FAFBFD] p-4 text-[12px]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-full bg-white px-2 py-0.5 font-mono text-[10px] font-bold text-[#111111] shadow-xs tabular-nums">
                            #{s.seq}
                          </span>
                          <span className="font-semibold text-[#111111]">{s.kind}</span>
                          {s.tool && (
                            <span className="rounded-full bg-blue-50 px-2 py-0.5 font-mono text-[10px] font-medium text-blue-700">
                              {s.tool}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-500">
                          <span title={s.city_ts ? `City: ${s.city_ts}` : `Real: ${s.real_ts}`}>
                            {formatShortTime(s.city_ts || s.real_ts)}
                          </span>
                          {s.city_ts && s.real_ts && formatShortTime(s.city_ts) !== formatShortTime(s.real_ts) && (
                            <span
                              className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600"
                              title={`Recorded real time: ${s.real_ts}`}
                            >
                              real {formatShortTime(s.real_ts)}
                            </span>
                          )}
                          {s.result && <StatusPill status={s.result} />}
                          {s.llm_cost > 0 && (
                            <span className="text-slate-600 tabular-nums">{formatUsd(s.llm_cost)}</span>
                          )}
                        </div>
                      </div>

                      {s.reasoning && (
                        <p className="mt-2.5 leading-relaxed text-slate-700">
                          <ReasoningText text={s.reasoning} />
                        </p>
                      )}

                      {(s.document_ids.length > 0 || s.evidence_ids.length > 0) && (
                        <div className="mt-3 flex flex-wrap gap-1.5">
                          {s.document_ids.map((docId) => (
                            <button
                              key={docId}
                              type="button"
                              onClick={() => setOpenDocId(docId)}
                              className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-indigo-700 transition-colors hover:bg-indigo-600 hover:text-white"
                            >
                              <AppIcon name="book" className="h-2.5 w-2.5" />
                              {docId}
                            </button>
                          ))}
                          {s.evidence_ids.map((evId) => (
                            <button
                              key={evId}
                              type="button"
                              onClick={() => {
                                setHighlightedEv(evId);
                                document.getElementById(`ev-${evId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                              }}
                              className="rounded-full border border-teal-200 bg-teal-50 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-teal-700 transition-colors hover:bg-teal-600 hover:text-white"
                            >
                              {evId}
                            </button>
                          ))}
                        </div>
                      )}

                      {s.uncertainty && (
                        <div className="mt-2.5 flex items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                          <AppIcon name="danger" className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                          <span><ReasoningText text={s.uncertainty} /></span>
                        </div>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </section>

        <aside className="min-w-0 space-y-5 lg:col-span-4">
          <section className="bento-card p-5">
            <h3 className="mb-3 text-[15px] font-semibold text-[#111111]">
              Freezes ({detail.freezes.length})
            </h3>
            {detail.freezes.length === 0 ? (
              <p className="text-[12px] text-slate-500">None</p>
            ) : (
              <div className="space-y-2.5">
                {detail.freezes.map((f) => (
                  <div
                    key={f.id}
                    className="rounded-2xl border border-black/[0.04] bg-[#FAFBFD] p-3.5 text-[12px]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-[#111111]">{f.account_id}</span>
                      <span className="font-mono font-bold text-[#111111] tabular-nums">
                        {formatTk(f.amount)}
                      </span>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <StatusPill status={f.status} variant="solid" />
                      {f.kind && <StatusPill status={f.kind} />}
                      {f.basis && (
                        <button
                          type="button"
                          onClick={() => setOpenDocId(f.basis)}
                          className="rounded-full bg-indigo-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-indigo-700 hover:bg-indigo-100"
                        >
                          {f.basis}
                        </button>
                      )}
                    </div>
                    {f.reject_reason && (
                      <p className="mt-2 font-mono text-[11px] font-semibold text-orange-700">
                        {f.reject_reason}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="bento-card p-5">
            <h3 className="mb-3 text-[15px] font-semibold text-[#111111]">
              Evidence ({detail.evidence.length})
            </h3>
            {detail.evidence.length === 0 ? (
              <p className="text-[12px] text-slate-500">None</p>
            ) : (
              <div className="max-h-[240px] space-y-2 overflow-y-auto thin-scroll">
                {detail.evidence.map((ev) => (
                  <div
                    key={ev.evidence_id}
                    id={`ev-${ev.evidence_id}`}
                    className={`rounded-2xl border p-3 text-[12px] transition-colors ${
                      highlightedEv === ev.evidence_id
                        ? 'border-teal-400 bg-teal-50/70'
                        : 'border-black/[0.04] bg-[#FAFBFD]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-[#111111]">
                        {ev.evidence_id}
                      </span>
                      <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-600 shadow-xs">
                        {ev.kind}
                      </span>
                    </div>
                    {ev.summary && (
                      <p className="mt-1 text-[11px] leading-snug text-slate-600">
                        <ReasoningText text={ev.summary} />
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="bento-card p-5">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AppIcon name="flag" className="h-4 w-4 text-amber-600" />
                <h3 className="text-[15px] font-semibold text-[#111111]">Correction</h3>
              </div>
              <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700">
                Used by AI
              </span>
            </div>
            <form onSubmit={handleCorrectionSubmit} className="no-print space-y-2.5">
              <div className="grid grid-cols-2 gap-1 rounded-full bg-slate-100 p-0.5 text-[11px] font-semibold">
                <button
                  type="button"
                  onClick={() => setMarkedWrong(true)}
                  className={`rounded-full py-1 transition-colors ${
                    markedWrong ? 'bg-[#0F172A] text-white' : 'text-slate-700'
                  }`}
                >
                  Marked wrong
                </button>
                <button
                  type="button"
                  onClick={() => setMarkedWrong(false)}
                  className={`rounded-full py-1 transition-colors ${
                    !markedWrong ? 'bg-[#0F172A] text-white' : 'text-slate-700'
                  }`}
                >
                  Review note
                </button>
              </div>
              <textarea
                rows={3}
                value={correctionText}
                onChange={(e) => setCorrectionText(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && correctionText.trim()) {
                    e.preventDefault();
                    void handleCorrectionSubmit(e);
                  }
                }}
                placeholder={markedWrong ? 'Why this decision was wrong' : 'Guidance for future similar cases'}
                aria-label="Correction reason"
                className="w-full resize-none rounded-2xl border border-slate-200 bg-[#F8F9FB] px-3.5 py-2.5 text-[12px] text-[#111111] placeholder:text-slate-400 focus:border-[#111111] focus:bg-white focus:outline-none"
              />
              <button
                type="submit"
                disabled={savingCorr || !correctionText.trim()}
                className="w-full rounded-full bg-[#111111] py-2.5 text-[12px] font-semibold text-white transition-colors hover:bg-[#262626] disabled:opacity-50"
              >
                {savingCorr ? 'Saving' : 'Save Correction'}
              </button>
            </form>

            {detail.corrections.length > 0 && (
              <div className="mt-4 space-y-2 border-t border-black/[0.05] pt-3">
                {detail.corrections.map((corr) => (
                  <div key={corr.id} className="rounded-2xl bg-amber-50/70 p-3 text-[11px]">
                    <div className="flex flex-wrap items-center justify-between gap-1 text-amber-800">
                      <span className="font-semibold">{corr.officer}</span>
                      <span className="inline-flex items-center gap-1 font-mono">
                        <span className="rounded bg-white px-1.5 py-0.5 text-[9px] font-bold text-amber-900">
                          {corr.marked_wrong ? 'WRONG' : 'NOTE'}
                        </span>
                        {formatShortTime(corr.at)}
                      </span>
                    </div>
                    <p className="mt-1 leading-snug text-slate-800">
                      <ReasoningText text={corr.why} />
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>
        </aside>
      </div>

      {openDocId && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/25 backdrop-blur-[2px]"
          onClick={() => setOpenDocId(null)}
        >
          <div
            role="dialog"
            aria-label={`Document ${openDocId}`}
            className="flex h-full w-full max-w-lg flex-col bg-white p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-start justify-between gap-3 border-b border-black/[0.06] pb-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[13px] font-bold text-[#111111]">{openDocId}</span>
                  {openDoc && (
                    <StatusPill
                      status={
                        openDoc.withdrawn_at
                          ? 'WITHDRAWN'
                          : openDoc.superseded
                            ? 'SUPERSEDED'
                            : 'ACTIVE'
                      }
                    />
                  )}
                </div>
                <h4 className="mt-1 text-[17px] font-semibold text-[#111111]">
                  {openDoc?.title ?? openDocId}
                </h4>
                {openDoc && (
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    {openDoc.issuer} · {openDoc.effective ?? '—'}
                    {openDoc.replaces ? ` · replaces ${openDoc.replaces}` : ''}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setOpenDocId(null)}
                aria-label="Close"
                className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F5F6F8] text-slate-600 hover:bg-slate-200"
              >
                <AppIcon name="close" className="h-4 w-4" />
              </button>
            </div>

            {openDoc ? (
              <div className="flex-1 space-y-4 overflow-y-auto thin-scroll">
                {openDoc.evidence_required.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {openDoc.evidence_required.map((ev) => (
                      <span
                        key={ev}
                        className="rounded-full bg-teal-50 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-teal-700"
                      >
                        {ev}
                      </span>
                    ))}
                  </div>
                )}
                <div className="rounded-2xl border border-slate-200/70 bg-[#F8F9FB] p-4">
                  <MarkdownView content={openDoc.body_text || 'No text'} />
                </div>
              </div>
            ) : (
              <p className="text-[13px] text-slate-500">Restricted</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
