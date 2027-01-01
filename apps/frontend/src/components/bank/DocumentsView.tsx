'use client';

import { useState } from 'react';
import type { BankDocument } from '@/api/client';
import { isSafeHttpUrl } from '@/lib/format';
import { AppIcon } from '../ui/AppIcon';
import { BankChip } from '../ui/BrandMark';
import { CopyButton } from '../ui/CopyButton';
import { MarkdownView } from '../ui/MarkdownView';
import { StatusPill } from '../ui/StatusPill';

interface Props {
  documents: BankDocument[];
  runFilter: string;
}

type DocStatusFilter = 'ALL' | 'ACTIVE' | 'SUPERSEDED' | 'WITHDRAWN' | 'PDF';

export function DocumentsView({ documents, runFilter }: Props) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<DocStatusFilter>('ALL');
  const [topicFilter, setTopicFilter] = useState('ALL');
  const [issuerFilter, setIssuerFilter] = useState('ALL');
  const [viewMode, setViewMode] = useState<'FORMATTED' | 'RAW'>('FORMATTED');
  const [selectedId, setSelectedId] = useState<string | null>(documents[0]?.doc_id ?? null);

  const topics = [...new Set(documents.map((d) => d.topic).filter((t): t is string => Boolean(t)))].sort();
  const issuers = [...new Set(documents.map((d) => d.issuer).filter(Boolean))].sort();

  const q = search.trim().toLowerCase();
  const filtered = documents.filter((d) => {
    if (filter === 'ACTIVE' && (d.withdrawn_at || d.superseded)) return false;
    if (filter === 'SUPERSEDED' && !d.superseded) return false;
    if (filter === 'WITHDRAWN' && !d.withdrawn_at) return false;
    if (filter === 'PDF' && d.format.toUpperCase() !== 'PDF') return false;
    if (topicFilter !== 'ALL' && (d.topic ?? 'GENERAL') !== topicFilter) return false;
    if (issuerFilter !== 'ALL' && d.issuer !== issuerFilter) return false;
    if (!q) return true;
    return [d.doc_id, d.title, d.topic ?? '', d.issuer, d.body_text ?? ''].some((v) =>
      v.toLowerCase().includes(q),
    );
  });
  const hasFilters = filter !== 'ALL' || topicFilter !== 'ALL' || issuerFilter !== 'ALL' || search.trim().length > 0;

  const activeDoc = filtered.find((d) => d.doc_id === selectedId) ?? filtered[0] ?? null;

  const activeCount = documents.filter((d) => !d.withdrawn_at && !d.superseded).length;
  const supersededCount = documents.filter((d) => d.superseded).length;
  const withdrawnCount = documents.filter((d) => Boolean(d.withdrawn_at)).length;

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      <section className="bento-card flex flex-col p-5 lg:col-span-5">
        <div className="mb-3 flex flex-wrap items-center gap-1.5 text-[10px] font-semibold">
          <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-emerald-800 tabular-nums">
            {activeCount} active
          </span>
          <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-amber-800 tabular-nums">
            {supersededCount} superseded
          </span>
          <span className="rounded-full bg-rose-50 px-2.5 py-0.5 text-rose-800 tabular-nums">
            {withdrawnCount} withdrawn
          </span>
        </div>
        <div className="relative mb-3">
          <AppIcon
            name="search"
            className="pointer-events-none absolute left-3.5 top-2.5 h-3.5 w-3.5 text-slate-400"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search"
            spellCheck={false}
            aria-label="Search documents"
            className="w-full rounded-full border border-slate-200 bg-[#F8F9FB] py-2 pl-9 pr-4 text-[12px] text-[#111111] placeholder:text-slate-400 focus:border-[#111111] focus:bg-white focus:outline-none"
          />
        </div>

        <div className="mb-3 flex flex-wrap gap-1">
          {(['ALL', 'ACTIVE', 'SUPERSEDED', 'WITHDRAWN', 'PDF'] as const).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`rounded-full px-2.5 py-1 text-[10px] font-semibold transition-colors ${
                filter === key
                  ? 'bg-[#111111] text-white'
                  : 'bg-[#F3F4F6] text-slate-600 hover:text-[#111111]'
              }`}
            >
              {key}
            </button>
          ))}
        </div>

        <div className="mb-3 flex flex-wrap gap-1.5">
          <select
            value={topicFilter}
            onChange={(e) => setTopicFilter(e.target.value)}
            aria-label="Filter documents by topic"
            className="rounded-full border border-slate-200 bg-[#F8F9FB] px-2.5 py-1 text-[11px] font-semibold text-slate-800 focus:outline-none"
          >
            <option value="ALL">All topics</option>
            {topics.map((t) => (
              <option key={t} value={t}>{t.replace(/_/g, ' ')}</option>
            ))}
          </select>
          <select
            value={issuerFilter}
            onChange={(e) => setIssuerFilter(e.target.value)}
            aria-label="Filter documents by issuer"
            className="rounded-full border border-slate-200 bg-[#F8F9FB] px-2.5 py-1 text-[11px] font-semibold text-slate-800 focus:outline-none"
          >
            <option value="ALL">All issuers</option>
            {issuers.map((iss) => (
              <option key={iss} value={iss}>{iss}</option>
            ))}
          </select>
          {hasFilters && (
            <button
              type="button"
              onClick={() => {
                setFilter('ALL');
                setTopicFilter('ALL');
                setIssuerFilter('ALL');
                setSearch('');
              }}
              className="inline-flex items-center gap-1 rounded-full border border-orange-200 bg-orange-50 px-2.5 py-1 text-[10px] font-semibold text-orange-800 hover:bg-orange-100"
            >
              <AppIcon name="close" className="h-3 w-3" /> Clear
            </button>
          )}
        </div>

        {runFilter && (
          <div className="mb-3 rounded-xl bg-blue-50 px-3 py-1.5 font-mono text-[11px] font-medium text-blue-800">
            Run {runFilter}
          </div>
        )}

        <div className="max-h-[560px] space-y-2 overflow-y-auto pr-1 thin-scroll">
          {filtered.map((d) => {
            const docStatus = d.withdrawn_at
              ? 'WITHDRAWN'
              : d.superseded
                ? 'SUPERSEDED'
                : 'ACTIVE';
            const selected = activeDoc?.doc_id === d.doc_id;
            return (
              <button
                key={d.doc_id}
                type="button"
                onClick={() => setSelectedId(d.doc_id)}
                className={`block w-full rounded-2xl border p-3.5 text-left transition-colors ${
                  selected
                    ? 'border-[#111111] bg-[#111111] text-white'
                    : 'border-black/[0.04] bg-[#FAFBFD] text-[#111111] hover:bg-[#F1F3F6]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[12px] font-bold">{d.doc_id}</span>
                  <StatusPill status={docStatus} variant={selected ? 'solid' : 'soft'} />
                </div>
                <div className={`mt-1 line-clamp-1 text-[12px] font-medium ${selected ? 'text-white/95' : 'text-slate-700'}`}>
                  {d.title}
                </div>
                <div className={`mt-1 flex items-center gap-2 text-[10px] ${selected ? 'text-white/70' : 'text-slate-500'}`}>
                  <span>{d.issuer}</span>
                  <span>·</span>
                  <span>{d.format}</span>
                </div>
              </button>
            );
          })}
          {filtered.length === 0 && (
            <p className="py-10 text-center text-[12px] text-slate-500">No docs</p>
          )}
        </div>
      </section>

      <section className="bento-card p-6 lg:col-span-7">
        {activeDoc ? (
          <div className="space-y-4">
            <div className="border-b border-black/[0.06] pb-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[13px] font-bold text-[#111111]">
                    {activeDoc.doc_id}
                  </span>
                  <CopyButton value={activeDoc.doc_id} label="doc ID" />
                  <BankChip bankId={activeDoc.issuer} />
                  <span className="rounded-full bg-[#F3F4F6] px-2.5 py-0.5 text-[10px] font-semibold text-slate-600">
                    Read-only
                  </span>
                </div>
                <StatusPill
                  status={
                    activeDoc.withdrawn_at
                      ? 'WITHDRAWN'
                      : activeDoc.superseded
                        ? 'SUPERSEDED'
                        : 'ACTIVE'
                  }
                  variant="solid"
                />
              </div>

              <h3 className="mt-2.5 text-[20px] font-semibold tracking-[-0.02em] text-[#111111]">
                {activeDoc.title}
              </h3>

              <div className="mt-2 flex flex-wrap items-center gap-3 font-mono text-[12px] text-slate-500">
                <span>eff {activeDoc.effective ?? '—'}</span>
                {activeDoc.issued && <span>issued {activeDoc.issued}</span>}
                {activeDoc.replaces && <span>replaces {activeDoc.replaces}</span>}
                {activeDoc.withdrawn_at && (
                  <span className="font-semibold text-rose-700">
                    withdrawn {activeDoc.withdrawn_at}
                  </span>
                )}
              </div>

              {activeDoc.file_url && (
                <div className="mt-3">
                  {isSafeHttpUrl(activeDoc.file_url) ? (
                    <a
                      href={activeDoc.file_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-3 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-100"
                    >
                      <AppIcon name="doc" className="h-3.5 w-3.5" /> PDF
                      <AppIcon name="external" className="h-3 w-3" />
                    </a>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F3F4F6] px-3 py-1 text-[11px] font-medium text-slate-600">
                      <AppIcon name="doc" className="h-3.5 w-3.5" /> OCR PDF
                    </span>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5">
                {activeDoc.evidence_required.map((ev) => (
                  <span
                    key={ev}
                    className="rounded-full border border-teal-200 bg-teal-50 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-teal-700"
                  >
                    {ev}
                  </span>
                ))}
              </div>
              <div className="inline-flex shrink-0 rounded-full bg-slate-100 p-0.5 text-[10px] font-semibold">
                {(['FORMATTED', 'RAW'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setViewMode(m)}
                    className={`rounded-full px-2.5 py-1 transition-colors ${
                      viewMode === m ? 'bg-[#0F172A] text-white' : 'text-slate-600 hover:text-slate-950'
                    }`}
                  >
                    {m === 'FORMATTED' ? 'Formatted' : 'Raw'}
                  </button>
                ))}
              </div>
            </div>

            <div className="max-h-[480px] overflow-y-auto rounded-2xl border border-slate-200/70 bg-[#F7F8FA] p-5 thin-scroll">
              {viewMode === 'FORMATTED' ? (
                <MarkdownView content={activeDoc.body_text || 'No text'} />
              ) : (
                <pre className="whitespace-pre-wrap font-mono text-[12px] leading-relaxed text-slate-800">
                  {activeDoc.body_text || 'No text'}
                </pre>
              )}
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center py-24 text-center text-slate-500">
            <AppIcon name="book" className="mb-2 h-6 w-6 text-slate-300" />
            <p className="text-[13px]">Select doc</p>
          </div>
        )}
      </section>
    </div>
  );
}
