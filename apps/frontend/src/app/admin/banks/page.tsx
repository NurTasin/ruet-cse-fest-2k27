'use client';

import { AdminBanks } from '@/components/admin/AdminBanks';
import { useAdminData } from '@/components/providers/AdminDataProvider';
import { DashboardSkeleton } from '@/components/ui/CopyButton';

export default function AdminBanksPage() {
  const { banks, busyBankId, handleBankAction, initialLoading } = useAdminData();
  if (initialLoading) return <DashboardSkeleton />;
  return <AdminBanks banks={banks} busyBankId={busyBankId} onAction={handleBankAction} />;
}
