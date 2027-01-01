'use client';

import { useRouter } from 'next/navigation';
import { AdminOverview } from '@/components/admin/AdminOverview';
import { useAdminData } from '@/components/providers/AdminDataProvider';
import { DashboardSkeleton } from '@/components/ui/CopyButton';

export default function AdminOverviewPage() {
  const router = useRouter();
  const { health, banks, activity, costs, runFilter, searchQuery, setSearchQuery, setOnlyFailures, initialLoading } =
    useAdminData();

  if (initialLoading) return <DashboardSkeleton />;

  return (
    <AdminOverview
      health={health}
      banks={banks}
      activity={activity}
      costs={costs}
      runScoped={Boolean(runFilter)}
      exploreQuery={searchQuery}
      onExploreQueryChange={setSearchQuery}
      onNavigateTab={(tab, fail) => {
        if (typeof fail === 'boolean') setOnlyFailures(fail);
        if (tab === 'BANKS') router.push('/admin/banks');
        else if (tab === 'COSTS') router.push('/admin/costs');
        else router.push(fail ? '/admin/activity?failures=1' : '/admin/activity');
      }}
    />
  );
}
