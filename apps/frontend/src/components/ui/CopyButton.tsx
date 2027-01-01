'use client';

import { useState } from 'react';
import { AppIcon } from './AppIcon';

interface CopyButtonProps {
  value: string;
  label?: string;
}

export function CopyButton({ value, label }: CopyButtonProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = (e: React.MouseEvent) => {
    e.stopPropagation();
    void navigator.clipboard?.writeText(value).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={`Copy ${label ?? value}`}
      title={copied ? 'Copied' : `Copy ${label ?? value}`}
      className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/25"
    >
      <AppIcon name={copied ? 'check' : 'copy'} className={`h-3 w-3 ${copied ? 'text-emerald-600' : ''}`} />
    </button>
  );
}

export function DashboardSkeleton() {
  return (
    <div className="space-y-5" aria-busy="true" aria-label="Loading">
      <div className="grid gap-5 lg:grid-cols-12">
        <div className="bento-card h-[320px] animate-pulse bg-white/70 p-6 lg:col-span-8">
          <div className="h-4 w-36 rounded-full bg-slate-200" />
          <div className="mt-8 grid h-[170px] grid-cols-5 items-end gap-3">
            <div className="h-[75%] rounded-t-xl bg-slate-200" />
            <div className="h-[40%] rounded-t-xl bg-slate-200" />
            <div className="h-[60%] rounded-t-xl bg-slate-200" />
            <div className="h-[45%] rounded-t-xl bg-slate-200" />
            <div className="h-[35%] rounded-t-xl bg-slate-200" />
          </div>
        </div>
        <div className="bento-card h-[320px] animate-pulse bg-white/70 p-6 lg:col-span-4">
          <div className="h-4 w-28 rounded-full bg-slate-200" />
          <div className="mt-6 h-10 w-40 rounded-xl bg-slate-200" />
          <div className="mt-8 space-y-4">
            <div className="h-3 w-full rounded-full bg-slate-200" />
            <div className="h-3 w-3/4 rounded-full bg-slate-200" />
            <div className="h-3 w-1/2 rounded-full bg-slate-200" />
          </div>
        </div>
      </div>
      <div className="grid gap-5 lg:grid-cols-3">
        <div className="bento-card h-[210px] animate-pulse bg-white/70 p-6" />
        <div className="bento-card h-[210px] animate-pulse bg-white/70 p-6" />
        <div className="bento-card h-[210px] animate-pulse bg-white/70 p-6" />
      </div>
    </div>
  );
}
