'use client';

interface StatusPillProps {
  status: string;
  variant?: 'solid' | 'soft';
  className?: string;
}

const SOLID_MAP: Record<string, string> = {
  ACTIVE: 'bg-[#16B355] text-white',
  CONFIRMED: 'bg-[#16B355] text-white',
  APPROVED: 'bg-[#16B355] text-white',
  RECOVERED: 'bg-[#16B355] text-white',
  RELEASED: 'bg-[#16B355] text-white',
  DONE: 'bg-[#16B355] text-white',
  CONNECTED: 'bg-[#16B355] text-white',
  PERMANENT: 'bg-[#0F766E] text-white',
  REJECTED: 'bg-[#F95D3A] text-white',
  LAPSED: 'bg-[#EF4444] text-white',
  SUSPENDED: 'bg-[#EF4444] text-white',
  RELEASE_REFUSED: 'bg-[#F95D3A] text-white',
  LOST: 'bg-[#EF4444] text-white',
  CRITICAL: 'bg-[#EF4444] text-white',
  HIGH: 'bg-[#F97316] text-white',
  UNDER_REVIEW: 'bg-[#F59E0B] text-white',
  STARTING: 'bg-[#2563EB] text-white',
  TEMPORARY: 'bg-[#2563EB] text-white',
  RUNNING: 'bg-[#16B355] text-white',
  PARTIAL: 'bg-[#2563EB] text-white',
  OPEN: 'bg-[#2563EB] text-white',
  GATHERING: 'bg-[#6366F1] text-white',
  DECIDING: 'bg-[#F59E0B] text-white',
  ACTED: 'bg-[#0D9488] text-white',
  CLOSED: 'bg-[#111111] text-white',
  DUPLICATE: 'bg-slate-500 text-white',
  IGNORED: 'bg-[#F95D3A] text-white',
  WITHDRAWN: 'bg-[#EF4444] text-white',
  SUPERSEDED: 'bg-[#F59E0B] text-white',
  PENDING: 'bg-[#F59E0B] text-white',
  JOINING: 'bg-[#2563EB] text-white',
  ENDED: 'bg-slate-600 text-white',
};

const SOFT_MAP: Record<string, string> = {
  ACTIVE: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  APPROVED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  RECOVERED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  RELEASED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  CONNECTED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  RUNNING: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  PERMANENT: 'bg-teal-50 text-teal-700 border-teal-200',
  DONE: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  REJECTED: 'bg-orange-50 text-orange-700 border-orange-200',
  LAPSED: 'bg-rose-50 text-rose-700 border-rose-200',
  SUSPENDED: 'bg-rose-50 text-rose-700 border-rose-200',
  LOST: 'bg-rose-50 text-rose-700 border-rose-200',
  RELEASE_REFUSED: 'bg-orange-50 text-orange-700 border-orange-200',
  CRITICAL: 'bg-rose-50 text-rose-700 border-rose-200',
  HIGH: 'bg-orange-50 text-orange-700 border-orange-200',
  UNDER_REVIEW: 'bg-amber-50 text-amber-800 border-amber-200',
  PENDING: 'bg-amber-50 text-amber-800 border-amber-200',
  DECIDING: 'bg-amber-50 text-amber-800 border-amber-200',
  WITHDRAWN: 'bg-rose-50 text-rose-700 border-rose-200',
  SUPERSEDED: 'bg-amber-50 text-amber-800 border-amber-200',
  STARTING: 'bg-blue-50 text-blue-700 border-blue-200',
  TEMPORARY: 'bg-blue-50 text-blue-700 border-blue-200',
  PARTIAL: 'bg-blue-50 text-blue-700 border-blue-200',
  OPEN: 'bg-blue-50 text-blue-700 border-blue-200',
  JOINING: 'bg-blue-50 text-blue-700 border-blue-200',
  GATHERING: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  ACTED: 'bg-teal-50 text-teal-700 border-teal-200',
  CLOSED: 'bg-slate-100 text-slate-800 border-slate-200',
  ENDED: 'bg-slate-100 text-slate-700 border-slate-200',
  DUPLICATE: 'bg-slate-100 text-slate-600 border-slate-200',
  NORMAL: 'bg-slate-100 text-slate-600 border-slate-200',
  LOW: 'bg-slate-50 text-slate-500 border-slate-200',
  IGNORED: 'bg-orange-50 text-orange-700 border-orange-200',
};

export function StatusPill({ status, variant = 'soft', className = '' }: StatusPillProps) {
  const key = status.toUpperCase();
  const label = key.replace(/_/g, ' ');
  const style =
    variant === 'solid'
      ? SOLID_MAP[key] ?? 'bg-slate-700 text-white'
      : `border ${SOFT_MAP[key] ?? 'bg-slate-100 text-slate-700 border-slate-200'}`;

  return (
    <span
      className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-semibold tracking-[0.01em] ${style} ${className}`}
    >
      {label}
    </span>
  );
}
