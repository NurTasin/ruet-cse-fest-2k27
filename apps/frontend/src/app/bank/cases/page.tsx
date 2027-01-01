'use client';

import { useRouter } from 'next/navigation';
import { CasesView } from '@/components/bank/CasesView';
import { useBankData } from '@/components/providers/BankDataProvider';
import { DashboardSkeleton } from '@/components/ui/CopyButton';

export default function BankCasesPage() {
  const router = useRouter();
  const { bankId, cases, searchQuery, setSearchQuery, initialLoading } = useBankData();

  if (initialLoading) return <DashboardSkeleton />;

  return (
    <CasesView
      bankId={bankId}
      cases={cases}
      searchQuery={searchQuery}
      onSearchChange={setSearchQuery}
      onOpenCase={(item) => router.push(`/bank/cases/${encodeURIComponent(item.id)}`)}
    />
  );
}
