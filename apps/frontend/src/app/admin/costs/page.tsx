'use client';

import { AdminCosts } from '@/components/admin/AdminCosts';
import { useAdminData } from '@/components/providers/AdminDataProvider';
import { DashboardSkeleton } from '@/components/ui/CopyButton';

export default function AdminCostsPage() {
  const { costs, initialLoading } = useAdminData();
  if (initialLoading) return <DashboardSkeleton />;
  return <AdminCosts costs={costs} />;
}
