'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/components/providers/AuthProvider';
import { BrandMark } from '@/components/ui/BrandMark';

export default function HomePage() {
  const { user, checked } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!checked) return;
    if (!user) router.replace('/login');
    else if (user.role === 'ADMIN') router.replace('/admin');
    else router.replace('/bank');
  }, [checked, user, router]);

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-3 text-sm font-medium text-slate-600">
      <BrandMark />
      <span>Loading</span>
    </div>
  );
}
