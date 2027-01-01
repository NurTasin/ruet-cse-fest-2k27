'use client';

import { useRouter } from 'next/navigation';
import { FreezesView } from '@/components/bank/FreezesView';
import { useBankData } from '@/components/providers/BankDataProvider';
import { DashboardSkeleton } from '@/components/ui/CopyButton';

export default function BankFreezesPage() {
  const router = useRouter();
  const { bankId, freezes, initialLoading } = useBankData();
  if (initialLoading) return <DashboardSkeleton />;
  return (
    <FreezesView
      bankId={bankId}
      freezes={freezes}
      onOpenCaseById={(runId, caseId) =>
        router.push(`/bank/cases/${encodeURIComponent(`${runId}:${caseId}`)}`)
      }
    />
  );
}
