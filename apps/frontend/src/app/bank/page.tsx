'use client';

import { useRouter } from 'next/navigation';
import { BankOverview } from '@/components/bank/BankOverview';
import { useBankData } from '@/components/providers/BankDataProvider';
import { DashboardSkeleton } from '@/components/ui/CopyButton';

export default function BankOverviewPage() {
  const router = useRouter();
  const { bankId, cases, freezes, notices, documents, searchQuery, setSearchQuery, addNotice, initialLoading } =
    useBankData();

  if (initialLoading) return <DashboardSkeleton />;

  const activeDocCount = documents.filter((d) => !d.withdrawn_at && !d.superseded).length;
  const ruleChangeCount = documents.filter((d) => Boolean(d.withdrawn_at)).length;

  return (
    <BankOverview
      bankId={bankId}
      cases={cases}
      freezes={freezes}
      activeNoticeCount={notices.length}
      activeDocCount={activeDocCount}
      ruleChangeCount={ruleChangeCount}
      searchQuery={searchQuery}
      onSearchChange={setSearchQuery}
      onOpenCase={(item) => router.push(`/bank/cases/${encodeURIComponent(item.id)}`)}
      onNavigateTab={(tab) => {
        if (tab === 'FREEZES') router.push('/bank/freezes');
        else if (tab === 'NOTICES') router.push('/bank/notices');
        else if (tab === 'DOCUMENTS') router.push('/bank/documents');
        else router.push('/bank/cases');
      }}
      onQuickAddNotice={addNotice}
    />
  );
}
