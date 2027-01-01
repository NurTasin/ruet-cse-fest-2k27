'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { apiFetch, type CaseDetailResponse } from '@/api/client';
import { CaseDetail } from '@/components/bank/CaseDetail';
import { useBankData } from '@/components/providers/BankDataProvider';
import { DashboardSkeleton } from '@/components/ui/CopyButton';
import { useAutoRefresh } from '@/hooks/useAutoRefresh';

export default function BankCaseDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { bankId, documents, showToast } = useBankData();
  const rawId = decodeURIComponent(params?.id ?? '');

  const [detail, setDetail] = useState<CaseDetailResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const loadDetail = useCallback(async () => {
    if (!rawId) return;
    try {
      const res = await apiFetch<CaseDetailResponse>(
        `/api/bank/cases/${encodeURIComponent(rawId)}`,
      );
      setDetail(res);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load case');
    } finally {
      setLoading(false);
    }
  }, [rawId]);

  useEffect(() => {
    setLoading(true);
    void loadDetail();
  }, [loadDetail]);

  useAutoRefresh(loadDetail, Boolean(detail), 5000);

  const handleSaveCorrection = async (caseId: string, why: string) => {
    try {
      await apiFetch(`/api/bank/cases/${encodeURIComponent(caseId)}/correction`, {
        method: 'POST',
        body: JSON.stringify({ marked_wrong: true, why }),
      });
      showToast('Correction saved', 'success');
      await loadDetail();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Save failed', 'error');
    }
  };

  if (loading && !detail) return <DashboardSkeleton />;

  if (error && !detail) {
    return (
      <div className="bento-card p-10 text-center">
        <p className="text-[14px] font-semibold text-rose-700">{error}</p>
        <button
          type="button"
          onClick={() => router.push('/bank/cases')}
          className="mt-4 rounded-full bg-[#0F172A] px-5 py-2 text-[12px] font-semibold text-white"
        >
          Back to Cases
        </button>
      </div>
    );
  }

  if (!detail) return null;

  return (
    <CaseDetail
      bankId={bankId}
      detail={detail}
      documents={documents}
      onBack={() => router.push('/bank/cases')}
      onOpenLinkedCase={(lid, runId) =>
        router.push(`/bank/cases/${encodeURIComponent(lid.includes(':') ? lid : `${runId}:${lid}`)}`)
      }
      onSaveCorrection={handleSaveCorrection}
    />
  );
}
