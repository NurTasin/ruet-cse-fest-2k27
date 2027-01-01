'use client';

import { DocumentsView } from '@/components/bank/DocumentsView';
import { useBankData } from '@/components/providers/BankDataProvider';
import { DashboardSkeleton } from '@/components/ui/CopyButton';

export default function BankDocumentsPage() {
  const { documents, runFilter, initialLoading } = useBankData();
  if (initialLoading) return <DashboardSkeleton />;
  return <DocumentsView documents={documents} runFilter={runFilter} />;
}
