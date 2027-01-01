'use client';

import { useState } from 'react';
import type { BankSummary } from '@/api/client';
import { formatShortTime } from '@/lib/format';
import { AppIcon } from '../ui/AppIcon';
import { BankAvatar } from '../ui/BrandMark';
import { HatchedLimitBar } from '../ui/DataViz';
import { StatusPill } from '../ui/StatusPill';

interface Props {
  banks: BankSummary[];
  busyBankId: string | null;
  onAction: (bankId: string, action: 'approve' | 'suspend') => Promise<void>;
}

type BankFilter = 'ALL' | 'APPROVED' | 'PENDING' | 'SUSPENDED' | 'CONNECTED' | 'PENDING_USERS';

export function AdminBanks({ banks, busyBankId, onAction }: Props) {
  const [selectedId, setSelectedId] = useState<string>(banks[0]?.bank_id ?? 'BCB');
  const [filter, setFilter] = useState<BankFilter>('ALL');

  const pendingBanks = banks
    .map((b) => ({
      bank: b,
      pendingUsers: b.users.filter((u) => !u.approved_at && !u.suspended),
    }))
    .filter((item) => item.pendingUsers.length > 0 || (!item.bank.approved && !item.bank.suspended));

  const totalPendingUsers = pendingBanks.reduce((sum, x) => sum + x.pendingUsers.length, 0);

  const filteredBanks = banks.filter((b) => {
    const pendingUsers = b.users.filter((u) => !u.approved_at && !u.suspended).length;
    if (filter === 'APPROVED') return b.approved && !b.suspended;
    if (filter === 'PENDING') return !b.approved && !b.suspended;
    if (filter === 'SUSPENDED') return b.suspended;
    if (filter === 'CONNECTED') return b.connected;
    if (filter === 'PENDING_USERS') return pendingUsers > 0;
    return true;
  });

  const selected = banks.find((b) => b.bank_id === selectedId) ?? filteredBanks[0] ?? banks[0] ?? null;
  const selectedPendingCount = selected
    ? selected.users.filter((u) => !u.approved_at && !u.suspended).length
    : 0;
  const selectedApproveLabel = selected
    ? selected.suspended
      ? `Reactivate ${selected.bank_id}${selectedPendingCount > 0 ? ` (+${selectedPendingCount})` : ''}`
      : selected.approved && selectedPendingCount > 0
        ? `Approve ${selected.bank_id} (+${selectedPendingCount} pending)`
        : selected.approved
          ? `${selected.bank_id} Approved`
          : `Approve ${selected.bank_id}${selectedPendingCount > 0 ? ` (+${selectedPendingCount})` : ''}`
    : '';

  return (
    <div className="space-y-4">
      {totalPendingUsers > 0 && (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50/90 px-4 py-3 text-[12px] text-amber-950">
          <div className="flex flex-wrap items-center gap-2">
            <AppIcon name="clock" className="h-4 w-4 text-amber-600" />
            <span className="font-semibold">
              {totalPendingUsers} pending officer {totalPendingUsers === 1 ? 'account' : 'accounts'}
            </span>
            <span className="text-amber-800">
              ({pendingBanks
                .filter((p) => p.pendingUsers.length > 0)
                .map((p) => `${p.bank.bank_id}: ${p.pendingUsers.length}`)
                .join(', ')})
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {pendingBanks
              .filter((p) => p.pendingUsers.length > 0)
              .map(({ bank, pendingUsers }) => (
                <button
                  key={bank.bank_id}
                  type="button"
                  disabled={busyBankId === bank.bank_id}
                  onClick={() => {
                    setSelectedId(bank.bank_id);
                    void onAction(bank.bank_id, 'approve');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full bg-amber-900 px-3 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-amber-950 disabled:opacity-50"
                >
                  <AppIcon name="check" className="h-3 w-3" />
                  Approve {bank.bank_id} (+{pendingUsers.length})
                </button>
              ))}
          </div>
        </section>
      )}

      <div className="flex w-fit flex-wrap items-center gap-1 rounded-full border border-slate-200/80 bg-white p-1 shadow-xs">
        {([
          ['ALL', `All (${banks.length})`],
          ['APPROVED', 'Approved'],
          ['PENDING', 'Pending'],
          ['SUSPENDED', 'Suspended'],
          ['CONNECTED', 'Connected'],
          ['PENDING_USERS', `Pending Users (${totalPendingUsers})`],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setFilter(key)}
            className={`rounded-full px-3.5 py-1.5 text-[12px] font-medium transition-colors ${
              filter === key ? 'bg-[#0F172A] text-white' : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="grid gap-5 lg:grid-cols-12">
        <div className="grid gap-4 sm:grid-cols-2 lg:col-span-8">
          {filteredBanks.map((b) => {
            const isSelected = selected?.bank_id === b.bank_id;
            const status = b.suspended ? 'SUSPENDED' : b.approved ? 'APPROVED' : 'PENDING';
            const pendingUsers = b.users.filter((u) => !u.approved_at && !u.suspended).length;
            const totalFreezes = b.freeze_stats.total;
            const acceptPct =
              totalFreezes > 0 ? Math.round((b.freeze_stats.active / totalFreezes) * 100) : 0;

            return (
              <button
                key={b.bank_id}
                type="button"
                onClick={() => setSelectedId(b.bank_id)}
                className={`bento-card flex flex-col p-5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#111111]/30 ${
                  isSelected ? 'ring-2 ring-[#111111]' : 'hover:bg-white'
                }`}
              >
                <div className="mb-4 flex w-full items-start justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <BankAvatar bankId={b.bank_id} subBadge={pendingUsers > 0} />
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-[15px] font-semibold text-[#111111]">{b.bank_id}</h3>
                        {b.connected && (
                          <span className="h-2 w-2 rounded-full bg-emerald-500" title="Connected" />
                        )}
                      </div>
                      <p className="text-[12px] text-slate-500">{b.name}</p>
                    </div>
                  </div>
                  <StatusPill status={status} />
                </div>

                <HatchedLimitBar
                  label="Freezes"
                  usedText={`${b.freeze_stats.active}/${totalFreezes}`}
                  pct={acceptPct}
                  tone={b.suspended ? 'orange' : b.approved ? 'blue' : 'orange'}
                />

                <div className="mt-4 flex w-full items-center justify-between border-t border-black/[0.04] pt-3 text-[12px] text-slate-500">
                  <span className="tabular-nums">
                    Act <strong className="text-[#111111]">{b.activity_count}</strong>
                  </span>
                  <span className="tabular-nums">
                    Rej <strong className="text-orange-600">{b.freeze_stats.rejected}</strong>
                  </span>
                  <span className="inline-flex items-center gap-1 tabular-nums">
                    <AppIcon name="users" className="h-3.5 w-3.5" />
                    <strong className="text-[#111111]">{b.users.length}</strong>
                    {pendingUsers > 0 && (
                      <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                        +{pendingUsers}
                      </span>
                    )}
                  </span>
                </div>
              </button>
            );
          })}

          {filteredBanks.length === 0 && (
            <div className="bento-card sm:col-span-2 py-12 text-center text-[13px] text-slate-600">
              No matching banks
            </div>
          )}

          {/* Symmetry summary tile */}
          <div className="glass-insight relative flex flex-col justify-between overflow-hidden rounded-[24px] p-5 text-white shadow-[0_14px_34px_-12px_rgba(11,27,59,0.5)]">
            <div className="flex items-center justify-between text-[11px] font-semibold">
              <span className="rounded-full border border-white/35 bg-slate-950/30 px-2.5 py-0.5 backdrop-blur-sm">
                Network
              </span>
              <AppIcon name="bolt" className="h-4 w-4 text-amber-300" />
            </div>
            <div className="my-3 text-[36px] font-semibold leading-none tracking-[-0.04em] text-white tabular-nums">
              {banks.filter((b) => b.approved && !b.suspended).length}/{banks.length}
            </div>
            <div className="flex items-center justify-between text-[11px] font-medium text-slate-100 tabular-nums">
              <span>{banks.filter((b) => b.connected).length} connected</span>
              <span>{banks.reduce((s, b) => s + b.users.length, 0)} officers</span>
            </div>
          </div>
        </div>

        <aside className="lg:col-span-4">
          <div className="bento-card sticky top-24 p-6">
            {selected ? (
              <>
                <div className="mb-5 flex items-center justify-between">
                  <h3 className="text-[16px] font-semibold text-[#111111]">Tenant</h3>
                  <StatusPill
                    status={selected.suspended ? 'SUSPENDED' : selected.approved ? 'APPROVED' : 'PENDING'}
                  />
                </div>

                <div className="flex items-center gap-3 rounded-2xl bg-[#F5F6F8] p-4">
                  <BankAvatar bankId={selected.bank_id} size="lg" />
                  <div className="min-w-0">
                    <div className="truncate text-[16px] font-semibold text-[#111111]">
                      {selected.name}
                    </div>
                    <div className="text-[11px] font-medium text-slate-500">
                      {selected.connected ? 'FULL API' : 'LIMITED API'}
                    </div>
                  </div>
                </div>

                <div className="mt-5">
                  <div className="mb-2.5 flex items-center justify-between text-[12px]">
                    <span className="font-semibold text-[#111111]">
                      Users ({selected.users.length})
                    </span>
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                      <AppIcon name="bolt" className="h-3 w-3" /> AI active
                    </span>
                  </div>

                  {selected.users.length === 0 ? (
                    <p className="rounded-2xl border border-dashed border-slate-200 px-4 py-5 text-center text-[12px] text-slate-500">
                      No users
                    </p>
                  ) : (
                    <div className="max-h-[260px] space-y-2 overflow-y-auto thin-scroll">
                      {selected.users.map((u) => {
                        const uStatus = u.suspended
                          ? 'SUSPENDED'
                          : u.approved_at
                            ? 'APPROVED'
                            : 'PENDING';
                        return (
                          <div
                            key={u.id}
                            className="flex items-center justify-between gap-2 rounded-2xl border border-black/[0.04] bg-[#FAFBFD] px-3 py-2.5"
                          >
                            <div className="min-w-0">
                              <div className="truncate text-[12px] font-medium text-[#111111]">
                                {u.email}
                              </div>
                              <div className="font-mono text-[10px] text-slate-400">
                                {formatShortTime(u.created_at)}
                              </div>
                            </div>
                            <StatusPill status={uStatus} />
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="mt-6 space-y-2.5">
                  <button
                    type="button"
                    disabled={
                      busyBankId === selected.bank_id ||
                      (selected.approved && !selected.suspended && selectedPendingCount === 0)
                    }
                    onClick={() => void onAction(selected.bank_id, 'approve')}
                    className="flex w-full items-center justify-center gap-2 rounded-full bg-[#111111] py-3 text-[13px] font-semibold text-white transition-colors hover:bg-[#262626] disabled:opacity-45"
                  >
                    <AppIcon name="shield" className="h-4 w-4" />
                    {selectedApproveLabel}
                  </button>
                  <button
                    type="button"
                    disabled={busyBankId === selected.bank_id || selected.suspended}
                    onClick={() => void onAction(selected.bank_id, 'suspend')}
                    className="flex w-full items-center justify-center gap-2 rounded-full border border-rose-200 bg-rose-50 py-2.5 text-[13px] font-semibold text-rose-700 transition-colors hover:bg-rose-100 disabled:opacity-45"
                  >
                    <AppIcon name="shieldOff" className="h-4 w-4" />
                    {selected.suspended ? 'Portal Suspended' : 'Suspend Portal'}
                  </button>
                </div>
              </>
            ) : (
              <p className="text-sm text-slate-500">Select bank</p>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
