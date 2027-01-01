import { useState, type FormEvent } from 'react';
import { ShieldAlert, Building2, Lock } from 'lucide-react';
import { apiFetch, type PortalUser } from '../api/client.ts';

interface Props {
  onLogin: (user: PortalUser) => void;
}

type Mode = 'BANK_LOGIN' | 'BANK_SIGNUP' | 'ADMIN_LOGIN';

export function AuthPage({ onLogin }: Props) {
  const [mode, setMode] = useState<Mode>('BANK_LOGIN');
  const [email, setEmail] = useState('officer@bcb.local');
  const [password, setPassword] = useState('');
  const [bankId, setBankId] = useState('BCB');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const switchMode = (next: Mode) => {
    setMode(next);
    setError(null);
    setInfo(null);
    if (next === 'ADMIN_LOGIN') setEmail('admin@goldenhour.local');
    else if (next === 'BANK_LOGIN') setEmail('officer@bcb.local');
    else setEmail('');
    setPassword('');
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setLoading(true);
    try {
      if (mode === 'ADMIN_LOGIN') {
        const res = await apiFetch<{ user: PortalUser }>('/api/auth/admin/login', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        });
        onLogin(res.user);
      } else if (mode === 'BANK_LOGIN') {
        const res = await apiFetch<{ user: PortalUser }>('/api/auth/banks/login', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        });
        onLogin(res.user);
      } else {
        const res = await apiFetch<{ message: string }>('/api/auth/banks/register', {
          method: 'POST',
          body: JSON.stringify({ email, password, bank_id: bankId }),
        });
        setInfo(res.message);
        setPassword('');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 px-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900/90 p-8 shadow-2xl">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-white">Golden Hour</h1>
            <p className="text-xs text-slate-400">Byte City Cross-Bank AI Fraud Response</p>
          </div>
        </div>

        <div className="mb-6 grid grid-cols-3 gap-1 rounded-xl bg-slate-950 p-1 text-xs font-medium">
          <button
            type="button"
            onClick={() => switchMode('BANK_LOGIN')}
            className={`rounded-lg py-2 transition ${mode === 'BANK_LOGIN' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'}`}
          >
            Bank Sign In
          </button>
          <button
            type="button"
            onClick={() => switchMode('BANK_SIGNUP')}
            className={`rounded-lg py-2 transition ${mode === 'BANK_SIGNUP' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'}`}
          >
            Bank Sign Up
          </button>
          <button
            type="button"
            onClick={() => switchMode('ADMIN_LOGIN')}
            className={`rounded-lg py-2 transition ${mode === 'ADMIN_LOGIN' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'}`}
          >
            Admin
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'BANK_SIGNUP' && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Bank</label>
              <div className="relative">
                <Building2 className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
                <select
                  value={bankId}
                  onChange={(e) => setBankId(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 py-2 pl-9 pr-3 text-sm text-white focus:border-amber-500 focus:outline-none"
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
            <label className="mb-1 block text-xs font-medium text-slate-300">Email</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@bank.local"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-amber-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">Password</label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
              <input
                type="password"
                required
                minLength={mode === 'BANK_SIGNUP' ? 6 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 py-2 pl-9 pr-3 text-sm text-white placeholder-slate-500 focus:border-amber-500 focus:outline-none"
              />
            </div>
          </div>

          {error && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}
          {info && (
            <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
              {info}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-lg bg-amber-500 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-amber-400 disabled:opacity-50"
          >
            {loading
              ? 'Please wait...'
              : mode === 'BANK_SIGNUP'
                ? 'Request Portal Access'
                : mode === 'ADMIN_LOGIN'
                  ? 'Sign In to Admin Panel'
                  : 'Sign In to Bank Portal'}
          </button>
        </form>

        <p className="mt-5 text-center text-[11px] text-slate-500">
          Bank portal accounts require admin approval. AI case handling runs autonomously regardless of portal status.
        </p>
      </div>
    </div>
  );
}
