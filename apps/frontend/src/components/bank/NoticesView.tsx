'use client';

import { useState, type FormEvent } from 'react';
import type { BankNotice } from '@/api/client';
import { formatShortTime } from '@/lib/format';
import { AppIcon } from '../ui/AppIcon';

interface Props {
  bankId: string;
  notices: BankNotice[];
  onAdd: (body: string) => Promise<void>;
  onUpdate: (id: number, body: string) => Promise<void>;
  onDelete: (id: number) => Promise<void>;
}

export function NoticesView({ bankId, notices, onAdd, onUpdate, onDelete }: Props) {
  const [newNotice, setNewNotice] = useState('');
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editingBody, setEditingBody] = useState('');
  const [busyId, setBusyId] = useState<number | null>(null);

  const q = search.trim().toLowerCase();
  const visibleNotices = q
    ? notices.filter((n) => n.body.toLowerCase().includes(q))
    : notices;

  const handleAdd = async (e: FormEvent) => {
    e.preventDefault();
    if (!newNotice.trim()) return;
    setAdding(true);
    try {
      await onAdd(newNotice.trim());
      setNewNotice('');
    } finally {
      setAdding(false);
    }
  };

  const handleSave = async (id: number) => {
    if (!editingBody.trim()) return;
    setBusyId(id);
    try {
      await onUpdate(id, editingBody.trim());
      setEditingId(null);
    } finally {
      setBusyId(null);
    }
  };

  const handleRemove = async (id: number) => {
    setBusyId(id);
    try {
      await onDelete(id);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      <div className="lg:col-span-5">
        <section className="bento-card p-6">
          <div className="mb-4 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-2xl bg-blue-50 text-blue-600">
                <AppIcon name="bell" className="h-4 w-4" />
              </div>
              <h2 className="text-[16px] font-semibold text-[#111111]">{bankId} Notice</h2>
            </div>
            <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-[10px] font-semibold text-amber-800">
              Q&amp;A only
            </span>
          </div>

          <form onSubmit={handleAdd} className="space-y-3">
            <label htmlFor="notice-input" className="sr-only">
              Notice text
            </label>
            <textarea
              id="notice-input"
              rows={4}
              value={newNotice}
              onChange={(e) => setNewNotice(e.target.value)}
              placeholder="Opening hours, service alert..."
              className="w-full resize-none rounded-2xl border border-slate-200 bg-[#F8F9FB] px-3.5 py-2.5 text-[13px] text-[#111111] placeholder:text-slate-400 focus:border-[#111111] focus:bg-white focus:outline-none"
            />
            <button
              type="submit"
              disabled={adding || !newNotice.trim()}
              className="flex w-full items-center justify-center gap-1.5 rounded-full bg-[#111111] py-2.5 text-[13px] font-semibold text-white transition-colors hover:bg-[#262626] disabled:opacity-50"
            >
              <AppIcon name="plus" className="h-4 w-4" />
              {adding ? 'Saving' : 'Add Notice'}
            </button>
          </form>
        </section>
      </div>

      <div className="lg:col-span-7">
        <section className="bento-card p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[16px] font-semibold text-[#111111]">
              Active ({visibleNotices.length}/{notices.length})
            </h3>
            <div className="flex items-center gap-2">
              {notices.length > 0 && (
                <div className="relative">
                  <AppIcon
                    name="search"
                    className="pointer-events-none absolute left-3 top-2 h-3.5 w-3.5 text-slate-400"
                  />
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Filter notices..."
                    aria-label="Filter notices"
                    className="w-40 rounded-full border border-slate-200 bg-[#F8F9FB] py-1 pl-8 pr-3 text-[12px] text-[#111111] placeholder:text-slate-400 focus:border-[#111111] focus:bg-white focus:outline-none"
                  />
                </div>
              )}
              <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                Live
              </span>
            </div>
          </div>

          {visibleNotices.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-200 py-14 text-center text-[13px] text-slate-500">
              {notices.length === 0 ? 'No active notices' : 'No matching notices'}
            </div>
          ) : (
            <div className="space-y-3">
              {visibleNotices.map((n) => (
                <article
                  key={n.id}
                  className="rounded-2xl border border-black/[0.05] bg-[#FAFBFD] p-4"
                >
                  {editingId === n.id ? (
                    <div className="space-y-2.5">
                      <textarea
                        rows={3}
                        value={editingBody}
                        onChange={(e) => setEditingBody(e.target.value)}
                        aria-label="Edit notice"
                        className="w-full rounded-2xl border border-slate-300 bg-white px-3 py-2 text-[13px] text-[#111111] focus:border-[#111111] focus:outline-none"
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={busyId === n.id}
                          onClick={() => void handleSave(n.id)}
                          className="rounded-full bg-[#111111] px-4 py-1.5 text-[12px] font-semibold text-white disabled:opacity-50"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="rounded-full border border-slate-200 bg-white px-4 py-1.5 text-[12px] font-medium text-slate-600"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
                      <div>
                        <p className="text-[14px] leading-relaxed text-[#111111]">{n.body}</p>
                        <p className="mt-1.5 font-mono text-[11px] text-slate-500">
                          {formatShortTime(n.updated_at)}
                        </p>
                      </div>
                      <div className="flex shrink-0 gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(n.id);
                            setEditingBody(n.body);
                          }}
                          className="inline-flex items-center gap-1 rounded-full border border-black/[0.06] bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-[#F3F4F6]"
                        >
                          <AppIcon name="edit" className="h-3 w-3" /> Edit
                        </button>
                        <button
                          type="button"
                          disabled={busyId === n.id}
                          onClick={() => void handleRemove(n.id)}
                          aria-label="Remove notice"
                          className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-3 py-1.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                        >
                          <AppIcon name="trash" className="h-3 w-3" /> Remove
                        </button>
                      </div>
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
