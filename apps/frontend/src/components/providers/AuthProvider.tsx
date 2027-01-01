'use client';

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch, setUnauthorizedHandler, type PortalUser } from '@/api/client';

interface AuthContextValue {
  user: PortalUser | null;
  checked: boolean;
  setUser: (u: PortalUser | null) => void;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [user, setUser] = useState<PortalUser | null>(null);
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setUser(null);
      router.replace('/login');
    });

    apiFetch<{ user: PortalUser }>('/api/auth/me', { skipAuthRedirect: true })
      .then((res) => setUser(res.user))
      .catch(() => setUser(null))
      .finally(() => setChecked(true));

    return () => setUnauthorizedHandler(null);
  }, [router]);

  const logout = useCallback(async () => {
    const target = user?.role === 'ADMIN' ? '/ops/login' : '/login';
    await apiFetch('/api/auth/logout', { method: 'POST', skipAuthRedirect: true }).catch(() => {});
    setUser(null);
    window.location.replace(target);
  }, [user?.role]);

  return (
    <AuthContext.Provider value={{ user, checked, setUser, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
