'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, apiFetch, type PortalUser } from '@/api/client';
import { AppIcon } from './ui/AppIcon';
import { BankLogo } from './ui/BankLogo';
import { BrandMark, BankChip } from './ui/BrandMark';

interface Props {
  onLogin: (user: PortalUser) => void;
  variant?: 'BANK' | 'ADMIN';
}

type BankMode = 'BANK_LOGIN' | 'BANK_SIGNUP';

export function AuthPage({ onLogin, variant = 'BANK' }: Props) {
  const isAdminPortal = variant === 'ADMIN';
  const [mode, setMode] = useState<BankMode>('BANK_LOGIN');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [bankId, setBankId] = useState('BCB');
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const switchMode = (next: BankMode) => {
    setMode(next);
    setError(null);
    setErrorCode(null);
    setInfo(null);
    setPassword('');
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setErrorCode(null);
    setInfo(null);
    setLoading(true);
    try {
      if (isAdminPortal) {
        const res = await apiFetch<{ user: PortalUser }>('/api/auth/admin/login', {
          method: 'POST',
          skipAuthRedirect: true,
          body: JSON.stringify({ email, password }),
        });
        onLogin(res.user);
      } else if (mode === 'BANK_LOGIN') {
        const res = await apiFetch<{ user: PortalUser }>('/api/auth/banks/login', {
          method: 'POST',
          skipAuthRedirect: true,
          body: JSON.stringify({ email, password }),
        });
        onLogin(res.user);
      } else {
        const res = await apiFetch<{ message: string }>('/api/auth/banks/register', {
          method: 'POST',
          skipAuthRedirect: true,
          body: JSON.stringify({ email, password, bank_id: bankId }),
        });
        setInfo(res.message);
        setPassword('');
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorCode(err.code);
        setError(err.message);
      } else {
        setError(err instanceof Error ? err.message : 'Sign in failed');
      }
    } finally {
      setLoading(false);
    }
  };

  const isPending = errorCode === 'PENDING_APPROVAL' || errorCode === 'BANK_PENDING_APPROVAL';
  const isSuspended = errorCode === 'ACCOUNT_SUSPENDED' || errorCode === 'BANK_SUSPENDED';
  const isEmailExists = !isAdminPortal && mode === 'BANK_SIGNUP' && errorCode === 'EMAIL_EXISTS';

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="grid w-full max-w-[920px] gap-6 md:grid-cols-12">
        <div className="glass-insight relative flex flex-col justify-between overflow-hidden rounded-[28px] p-8 text-white shadow-[0_20px_50px_-20px_rgba(37,99,235,0.35)] md:col-span-6">
          <div
            className="pointer-events-none absolute -right-12 -top-12 h-56 w-56 rotate-[25deg] rounded-[34px] border-[12px] border-white/25"
            aria-hidden="true"
          />

          <div className="relative">
            <div className="inline-flex items-center gap-2 rounded-full border border-white/35 bg-slate-950/30 px-3 py-1 text-[11px] font-semibold backdrop-blur-sm">
              <AppIcon name="clock" className="h-3.5 w-3.5 text-amber-300" />
              {isAdminPortal ? 'Internal Console' : 'Golden Hour'}
            </div>
            <h1 className="mt-6 text-[36px] font-semibold leading-[1.08] tracking-[-0.03em] text-white">
              bytebank
            </h1>
            <p className="mt-2 text-[15px] font-medium text-slate-100">
              {isAdminPortal ? 'Platform Control Access' : 'Interbank Fraud Response'}
            </p>
            <p className="mt-1 text-[12px] font-medium text-white/80">
              by <span className="font-semibold text-white">Starora</span>
            </p>
          </div>

          <div className="relative mt-10 space-y-4">
            <div className="flex flex-wrap gap-1.5">
              {['BCB', 'DOEL', 'NEON', 'OHB', 'SKY'].map((id) => (
                <span
                  key={id}
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/35 bg-slate-950/30 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur-sm"
                >
                  <BankLogo bankId={id} className="h-3.5 w-3.5" />
                  {id}
                </span>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-3 rounded-2xl border border-white/25 bg-slate-950/30 p-3.5 text-[12px] text-white backdrop-blur-sm">
              <div className="flex items-center gap-2">
                <AppIcon name="lock" className="h-4 w-4 shrink-0 text-amber-300" />
                <span className="font-semibold">
                  {isAdminPortal ? 'Restricted' : 'Bank-scoped'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <AppIcon name="bolt" className="h-4 w-4 shrink-0 text-amber-300" />
                <span className="font-semibold">Autonomous AI</span>
              </div>
            </div>
          </div>
        </div>

        <div className="bento-card flex flex-col justify-center p-7 sm:p-9 md:col-span-6">
          <div className="mb-6 flex items-center justify-between">
            <BrandMark subtitle={isAdminPortal ? 'ops' : undefined} />
            <span className="rounded-full bg-slate-100 px-3 py-1 text-[11px] font-semibold text-slate-700">
              {isAdminPortal ? 'Ops Auth' : 'Bank Portal'}
            </span>
          </div>

          {!isAdminPortal && (
            <div
              role="tablist"
              aria-label="Auth mode"
              className="mb-6 grid grid-cols-2 gap-1 rounded-full bg-slate-100 p-1 text-[12px] font-medium"
            >
              {([
                ['BANK_LOGIN', 'Sign In'],
                ['BANK_SIGNUP', 'Sign Up'],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={mode === key}
                  onClick={() => switchMode(key)}
                  className={`rounded-full py-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/25 ${
                    mode === key
                      ? 'bg-[#0F172A] text-white shadow-xs'
                      : 'text-slate-700 hover:text-slate-950'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}

          <form method="post" onSubmit={handleSubmit} className="space-y-4">
            {!isAdminPortal && mode === 'BANK_SIGNUP' && (
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label htmlFor="auth-bank" className="text-[12px] font-medium text-slate-700">
                    Bank
                  </label>
                  <BankChip bankId={bankId} />
                </div>
                <div className="relative">
                  <AppIcon
                    name="bank"
                    className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-slate-500"
                  />
                  <select
                    id="auth-bank"
                    name="bank_id"
                    value={bankId}
                    onChange={(e) => setBankId(e.target.value)}
                    className="w-full rounded-2xl border border-slate-200 bg-slate-50 py-2.5 pl-10 pr-4 text-[13px] font-medium text-slate-950 focus:border-slate-900 focus:bg-white focus:outline-none"
                  >
                    <option value="BCB">BCB — Byte City Bank</option>
                    <option value="DOEL">DOEL — Doel Wallet</option>
                    <option value="NEON">NEON — Neon Bank</option>
                    <option value="OHB">OHB — Old Harbour Bank</option>
                    <option value="SKY">SKY — Skyline Bank</option>
                  </select>
                </div>
              </div>
            )}

            <div>
              <label htmlFor="auth-email" className="mb-1.5 block text-[12px] font-medium text-slate-700">
                Email
              </label>
              <div className="relative">
                <AppIcon
                  name="mail"
                  className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-slate-500"
                />
                <input
                  id="auth-email"
                  name="email"
                  type="email"
                  required
                  autoComplete="email"
                  spellCheck={false}
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (error) { setError(null); setErrorCode(null); }
                  }}
                  placeholder={isAdminPortal ? 'operator email' : 'name@bank.domain'}
                  className="w-full rounded-2xl border border-slate-200 bg-slate-50 py-2.5 pl-10 pr-4 text-[13px] text-slate-950 placeholder:text-slate-500 focus:border-slate-900 focus:bg-white focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label htmlFor="auth-password" className="mb-1.5 block text-[12px] font-medium text-slate-700">
                Password
              </label>
              <div className="relative">
                <AppIcon
                  name="lock"
                  className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-slate-500"
                />
                <input
                  id="auth-password"
                  name="password"
                  type="password"
                  required
                  minLength={!isAdminPortal && mode === 'BANK_SIGNUP' ? 6 : 1}
                  autoComplete={!isAdminPortal && mode === 'BANK_SIGNUP' ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (error) { setError(null); setErrorCode(null); }
                  }}
                  placeholder="Password"
                  className="w-full rounded-2xl border border-slate-200 bg-slate-50 py-2.5 pl-10 pr-4 text-[13px] text-slate-950 placeholder:text-slate-500 focus:border-slate-900 focus:bg-white focus:outline-none"
                />
              </div>
            </div>

            {error && (
              <div
                role="alert"
                aria-live="polite"
                className={`flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-[12px] font-medium ${
                  isPending || isEmailExists
                    ? 'border-amber-200 bg-amber-50 text-amber-900'
                    : isSuspended
                      ? 'border-rose-200 bg-rose-50 text-rose-800'
                      : 'border-rose-200 bg-rose-50 text-rose-700'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <AppIcon name={isPending || isEmailExists ? 'clock' : 'danger'} className="h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
                {isEmailExists && (
                  <button
                    type="button"
                    onClick={() => switchMode('BANK_LOGIN')}
                    className="rounded-full bg-amber-900 px-3 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-amber-950"
                  >
                    Sign In →
                  </button>
                )}
              </div>
            )}

            {info && (
              <div
                role="status"
                aria-live="polite"
                className="flex items-center gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-[12px] font-medium text-emerald-800"
              >
                <AppIcon name="checkCircle" className="h-4 w-4 shrink-0" />
                <span>{info}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={loading || !mounted}
              className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#0F172A] py-3 text-[13px] font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/40 focus-visible:ring-offset-2"
            >
              <span>
                {loading
                  ? !isAdminPortal && mode === 'BANK_SIGNUP'
                    ? 'Submitting'
                    : 'Signing in'
                  : !isAdminPortal && mode === 'BANK_SIGNUP'
                    ? 'Request Access'
                    : 'Sign In'}
              </span>
              {!loading && <AppIcon name="arrowRight" className="h-4 w-4" />}
            </button>
          </form>

          <p className="mt-5 text-center text-[11px] font-medium text-slate-500">
            by <span className="font-semibold text-slate-800">Starora</span> · Golden Hour
          </p>
        </div>
      </div>
    </div>
  );
}
