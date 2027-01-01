import { useEffect, useState } from 'react';
import { apiFetch, type PortalUser } from './api/client.ts';
import { AuthPage } from './components/AuthPage.tsx';
import { AdminPanel } from './components/AdminPanel.tsx';
import { BankPortal } from './components/BankPortal.tsx';

export function App() {
  const [user, setUser] = useState<PortalUser | null>(null);
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    apiFetch<{ user: PortalUser }>('/api/auth/me')
      .then((res) => setUser(res.user))
      .catch(() => setUser(null))
      .finally(() => setChecked(true));
  }, []);

  const handleLogout = async () => {
    await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setUser(null);
  };

  if (!checked) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 text-sm text-slate-400">
        Loading Golden Hour...
      </div>
    );
  }

  if (!user) {
    return <AuthPage onLogin={setUser} />;
  }

  if (user.role === 'ADMIN') {
    return <AdminPanel user={user} onLogout={() => void handleLogout()} />;
  }

  return <BankPortal user={user} onLogout={() => void handleLogout()} />;
}
