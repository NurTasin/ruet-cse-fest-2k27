'use client';

import { Suspense, useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import { AdminActivity, type FeedView } from '@/components/admin/AdminActivity';
import { useAdminData } from '@/components/providers/AdminDataProvider';
import { DashboardSkeleton } from '@/components/ui/CopyButton';

function ActivityContent() {
  const params = useSearchParams();
  const { activity, onlyFailures, setOnlyFailures, searchQuery, setSearchQuery, initialLoading } =
    useAdminData();

  useEffect(() => {
    const failParam = params.get('failures');
    if (failParam === '1' || failParam === 'true') setOnlyFailures(true);
    const qParam = params.get('q');
    if (qParam !== null) setSearchQuery(qParam);
  }, [params, setOnlyFailures, setSearchQuery]);

  if (initialLoading) return <DashboardSkeleton />;

  const rawView = (params.get('view') ?? '').toUpperCase();
  const initialView: FeedView =
    rawView === 'CASES' || rawView === 'STEPS' || rawView === 'EVENTS' ? rawView : 'FREEZES';

  return (
    <AdminActivity
      activity={activity}
      onlyFailures={onlyFailures}
      onToggleFailures={setOnlyFailures}
      searchQuery={searchQuery}
      onSearchChange={setSearchQuery}
      initialView={initialView}
    />
  );
}

export default function AdminActivityPage() {
  return (
    <Suspense fallback={<DashboardSkeleton />}>
      <ActivityContent />
    </Suspense>
  );
}
