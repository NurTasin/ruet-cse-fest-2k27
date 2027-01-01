'use client';

import { NoticesView } from '@/components/bank/NoticesView';
import { useBankData } from '@/components/providers/BankDataProvider';
import { DashboardSkeleton } from '@/components/ui/CopyButton';

export default function BankNoticesPage() {
  const { bankId, notices, addNotice, updateNotice, deleteNotice, initialLoading } = useBankData();
  if (initialLoading) return <DashboardSkeleton />;
  return (
    <NoticesView
      bankId={bankId}
      notices={notices}
      onAdd={addNotice}
      onUpdate={updateNotice}
      onDelete={deleteNotice}
    />
  );
}
