'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { getBankMeta } from '@/lib/format';
import { AppIcon } from './AppIcon';
import { BankLogo } from './BankLogo';
import { BrandMark } from './BrandMark';

export interface NavTab {
  href: string;
  label: string;
  badge?: number;
  exact?: boolean;
}

interface TopNavProps {
  tabs: NavTab[];
  roleLabel: string;
  email: string;
  bankId?: string | null;
  alertCount?: number;
  alertHref?: string;
  onSearchClick?: () => void;
  autoRefresh: boolean;
  lastSyncedAt?: string | null;
  syncDegraded?: boolean;
  onToggleAutoRefresh: () => void;
  onManualRefresh: () => void;
  refreshing: boolean;
  onLogout: () => void;
}

function isTabActive(pathname: string, tab: NavTab): boolean {
  if (tab.exact) return pathname === tab.href;
  return pathname === tab.href || pathname.startsWith(`${tab.href}/`);
}

export function TopNav({
  tabs,
  roleLabel,
  email,
  bankId,
  alertCount = 0,
  alertHref,
  onSearchClick,
  autoRefresh,
  lastSyncedAt,
  syncDegraded = false,
  onToggleAutoRefresh,
  onManualRefresh,
  refreshing,
  onLogout,
}: TopNavProps) {
  const pathname = usePathname() || '/';
  const bankMeta = bankId ? getBankMeta(bankId) : null;

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/92 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-4 px-4 py-3 sm:px-6 lg:px-8">
        <Link
          href={tabs[0]?.href ?? '/'}
          className="rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/25"
        >
          <BrandMark subtitle={bankMeta ? bankMeta.id : 'admin'} />
        </Link>

        <nav
          aria-label="Primary"
          className="hidden items-center gap-1 rounded-full bg-slate-100 p-1 md:flex"
        >
          {tabs.map((tab) => {
            const active = isTabActive(pathname, tab);
            return (
              <Link
                key={tab.href}
                href={tab.href}
                aria-current={active ? 'page' : undefined}
                className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/30 ${
                  active
                    ? 'bg-[#0F172A] text-white shadow-xs'
                    : 'text-slate-700 hover:bg-white hover:text-[#0F172A]'
                }`}
              >
                <span>{tab.label}</span>
                {typeof tab.badge === 'number' && tab.badge > 0 && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                      active ? 'bg-white/20 text-white' : 'bg-slate-200/90 text-slate-800'
                    }`}
                  >
                    {tab.badge}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>

        <div className="flex shrink-0 items-center gap-2">
          {onSearchClick && (
            <button
              type="button"
              onClick={onSearchClick}
              aria-label="Open command palette"
              className="hidden h-9 items-center gap-2 rounded-full border border-slate-200 bg-white px-3 text-[12px] font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 xl:inline-flex focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/25"
            >
              <AppIcon name="search" className="h-3.5 w-3.5" />
              <span>Jump</span>
              <kbd className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-600">
                ⌘K
              </kbd>
            </button>
          )}

          <button
            type="button"
            onClick={onToggleAutoRefresh}
            title={lastSyncedAt ? `Last synced ${lastSyncedAt}` : 'Auto-refresh'}
            aria-label={autoRefresh ? 'Pause auto-refresh' : 'Resume auto-refresh'}
            className={`hidden items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-semibold transition-colors sm:inline-flex focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/25 ${
              syncDegraded
                ? 'border-rose-300 bg-rose-50 text-rose-800 hover:bg-rose-100'
                : autoRefresh
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                  : 'border-slate-300 bg-white text-slate-600 hover:text-slate-900'
            }`}
          >
            <AppIcon
              name={syncDegraded ? 'danger' : 'radio'}
              className={`h-3.5 w-3.5 ${
                syncDegraded
                  ? 'text-rose-600'
                  : autoRefresh
                    ? 'animate-pulse text-emerald-600'
                    : 'text-slate-500'
              }`}
            />
            <span>
              {syncDegraded
                ? 'Degraded'
                : autoRefresh
                  ? lastSyncedAt
                    ? `Live · ${lastSyncedAt}`
                    : 'Live'
                  : 'Paused'}
            </span>
          </button>

          <button
            type="button"
            onClick={onManualRefresh}
            aria-label="Refresh"
            className="flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/25"
          >
            <AppIcon name="refresh" className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
          </button>

          {onSearchClick && (
            <button
              type="button"
              onClick={onSearchClick}
              aria-label="Search"
              className="flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-100 xl:hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/25"
            >
              <AppIcon name="search" className="h-4 w-4" />
            </button>
          )}

          {alertHref && (
            <Link
              href={alertHref}
              aria-label={`Alerts (${alertCount})`}
              className="relative flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/25"
            >
              <AppIcon name="bell" className="h-4 w-4" />
              {alertCount > 0 && (
                <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#EA580C] px-1 text-[9px] font-bold text-white ring-2 ring-white tabular-nums">
                  {alertCount > 99 ? '99+' : alertCount}
                </span>
              )}
            </Link>
          )}

          <div className="hidden items-center gap-2 rounded-full border border-slate-200 bg-white py-1 pl-1 pr-2.5 lg:flex">
            <div
              className="flex h-7 w-7 items-center justify-center rounded-[9px] text-[11px] font-bold text-white"
              style={{ backgroundColor: bankMeta ? bankMeta.color : '#0F172A' }}
            >
              {bankMeta ? <BankLogo bankId={bankMeta.id} className="h-[18px] w-[18px]" /> : 'AD'}
            </div>
            <div className="flex flex-col leading-tight">
              <span className="text-[11px] font-semibold text-slate-900">{roleLabel}</span>
              <span className="max-w-[120px] truncate text-[10px] text-slate-600">{email}</span>
            </div>
          </div>

          <button
            type="button"
            onClick={onLogout}
            aria-label="Sign out"
            className="flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-700 transition-colors hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/25"
          >
            <AppIcon name="logout" className="h-4 w-4" />
          </button>
        </div>
      </div>

      <nav
        aria-label="Primary mobile"
        className="flex gap-1.5 overflow-x-auto px-4 pb-2.5 md:hidden thin-scroll"
      >
        {tabs.map((tab) => {
          const active = isTabActive(pathname, tab);
          return (
            <Link
              key={tab.href}
              href={tab.href}
              aria-current={active ? 'page' : undefined}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors ${
                active ? 'bg-[#0F172A] text-white' : 'bg-slate-100 text-slate-700'
              }`}
            >
              <span>{tab.label}</span>
              {typeof tab.badge === 'number' && tab.badge > 0 && (
                <span
                  className={`rounded-full px-1.5 text-[10px] tabular-nums ${
                    active ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-800'
                  }`}
                >
                  {tab.badge}
                </span>
              )}
            </Link>
          );
        })}
      </nav>
    </header>
  );
}
