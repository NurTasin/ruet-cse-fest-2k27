'use client';

import { getBankMeta } from '@/lib/format';
import { AppIcon } from './AppIcon';
import { BankLogo } from './BankLogo';

interface BrandMarkProps {
  subtitle?: string;
  compact?: boolean;
}

export function BrandMark({ subtitle, compact = false }: BrandMarkProps) {
  return (
    <div className="flex items-center gap-2.5 select-none">
      <div
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-gradient-to-br from-[#F97316] to-[#EA580C] text-white shadow-[0_4px_12px_-2px_rgba(249,115,22,0.45)]"
        aria-hidden="true"
      >
        <AppIcon name="shield" className="h-[18px] w-[18px]" />
      </div>
      {!compact && (
        <div className="flex flex-col leading-none">
          <span className="text-[19px] font-semibold tracking-[-0.03em] text-[#111111]">
            bytebank
          </span>
          {subtitle && (
            <span className="mt-0.5 text-[10px] font-medium tracking-[0.02em] text-slate-500">
              {subtitle}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

interface BankAvatarProps {
  bankId: string;
  size?: 'sm' | 'md' | 'lg';
  subBadge?: boolean;
}

export function BankAvatar({ bankId, size = 'md', subBadge = false }: BankAvatarProps) {
  const meta = getBankMeta(bankId);
  const dims =
    size === 'sm'
      ? 'h-8 w-8 rounded-[11px]'
      : size === 'lg'
        ? 'h-12 w-12 rounded-[16px]'
        : 'h-10 w-10 rounded-[13px]';
  const iconDims =
    size === 'sm' ? 'h-[18px] w-[18px]' : size === 'lg' ? 'h-7 w-7' : 'h-[22px] w-[22px]';

  return (
    <div className="relative inline-flex shrink-0">
      <div
        className={`flex ${dims} items-center justify-center text-white shadow-xs`}
        style={{ backgroundColor: meta.color }}
        title={`${meta.name} (${meta.id})`}
        aria-label={meta.name}
      >
        <BankLogo bankId={meta.id} className={iconDims} />
      </div>
      {subBadge && (
        <span
          className="absolute -bottom-0.5 -right-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-amber-400 ring-2 ring-white"
          aria-hidden="true"
        >
          <span className="h-1.5 w-1.5 rounded-full bg-white" />
        </span>
      )}
    </div>
  );
}

export function BankChip({ bankId }: { bankId: string }) {
  const meta = getBankMeta(bankId);
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-semibold"
      style={{
        backgroundColor: meta.softBg,
        color: meta.textColor,
        borderColor: meta.borderColor,
      }}
      title={meta.name}
    >
      <span
        className="flex h-4 w-4 items-center justify-center rounded-[5px] text-white"
        style={{ backgroundColor: meta.color }}
        aria-hidden="true"
      >
        <BankLogo bankId={meta.id} className="h-3 w-3" />
      </span>
      {meta.id}
    </span>
  );
}
