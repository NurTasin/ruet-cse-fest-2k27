'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AppIcon, type AppIconName } from './AppIcon';

export interface CommandItem {
  id: string;
  label: string;
  group: string;
  meta?: string;
  href?: string;
  icon: AppIconName;
  onSelect?: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  items: CommandItem[];
}

export function CommandPalette({ open, onClose, items }: CommandPaletteProps) {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIdx(0);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const q = query.trim().toLowerCase();
  const filtered = items
    .filter((it) => !q || `${it.label} ${it.group} ${it.meta ?? ''}`.toLowerCase().includes(q))
    .slice(0, 12);

  const runItem = (it: CommandItem | undefined) => {
    if (!it) return;
    if (it.onSelect) it.onSelect();
    else if (it.href) router.push(it.href);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/35 px-4 pt-[12vh] backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="Quick command palette"
        className="w-full max-w-lg overflow-hidden rounded-[24px] border border-black/10 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 border-b border-slate-200 px-4 py-3.5">
          <AppIcon name="search" className="h-4 w-4 text-slate-500" />
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIdx((i) => Math.min(filtered.length - 1, i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIdx((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                runItem(filtered[activeIdx]);
              }
            }}
            placeholder="Jump to page, case, run, doc..."
            spellCheck={false}
            className="w-full bg-transparent text-[14px] text-slate-900 placeholder:text-slate-400 focus:outline-none"
          />
          <kbd className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-600">
            ESC
          </kbd>
        </div>

        <div className="max-h-[340px] overflow-y-auto p-2 thin-scroll">
          {filtered.length === 0 ? (
            <p className="py-10 text-center text-[13px] text-slate-500">No matches</p>
          ) : (
            filtered.map((it, idx) => (
              <button
                key={it.id}
                type="button"
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => runItem(it)}
                className={`flex w-full items-center justify-between gap-3 rounded-2xl px-3.5 py-2.5 text-left text-[13px] transition-colors ${
                  idx === activeIdx ? 'bg-[#0F172A] text-white' : 'text-slate-800 hover:bg-slate-100'
                }`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <AppIcon
                    name={it.icon}
                    className={`h-4 w-4 shrink-0 ${idx === activeIdx ? 'text-orange-300' : 'text-slate-500'}`}
                  />
                  <span className="truncate font-medium">{it.label}</span>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {it.meta && (
                    <span
                      className={`font-mono text-[10px] ${idx === activeIdx ? 'text-slate-300' : 'text-slate-500'}`}
                    >
                      {it.meta}
                    </span>
                  )}
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      idx === activeIdx ? 'bg-white/15 text-white' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {it.group}
                  </span>
                </div>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
