'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { AuthPage } from '@/components/AuthPage';
import { useAuth } from '@/components/providers/AuthProvider';

export default function OpsAdminLoginPage() {
  const { user, checked, setUser } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!checked || !user) return;
    router.replace(user.role === 'ADMIN' ? '/admin' : '/bank');
  }, [checked, user, router]);

  return (
    <AuthPage
      variant="ADMIN"
      onLogin={(u) => {
        setUser(u);
        router.replace(u.role === 'ADMIN' ? '/admin' : '/bank');
      }}
    />
  );
}
