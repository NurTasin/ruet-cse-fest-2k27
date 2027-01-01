'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { apiFetch, ApiError, type CaseDetailResponse } from '@/api/client';
import { AppIcon } from '@/components/ui/AppIcon';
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
  const [error, setError] = useState<{ code?: string; message: string } | null>(null);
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
      if (err instanceof ApiError) {
        setError({ code: err.code, message: err.message });
      } else {
        setError({ message: err instanceof Error ? err.message : 'Unable to load case' });
      }
    } finally {
      setLoading(false);
    }
  }, [rawId]);

  useEffect(() => {
    setLoading(true);
    void loadDetail();
  }, [loadDetail]);

  useAutoRefresh(loadDetail, Boolean(detail), 5000);

  const handleSaveCorrection = async (caseId: string, why: string, markedWrong: boolean) => {
    try {
      await apiFetch(`/api/bank/cases/${encodeURIComponent(caseId)}/correction`, {
        method: 'POST',
        body: JSON.stringify({ marked_wrong: markedWrong, why }),
      });
      showToast('Correction saved', 'success');
      await loadDetail();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Save failed', 'error');
    }
  };

  if (loading && !detail) return <DashboardSkeleton />;

  if (error && !detail) {
    const isForbidden = error.code === 'FORBIDDEN';
    return (
      <div className="bento-card p-10 text-center">
        <div
          className={`mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl ${
            isForbidden ? 'bg-amber-50 text-amber-700' : 'bg-rose-50 text-rose-700'
          }`}
        >
          <AppIcon name={isForbidden ? 'lock' : 'danger'} className="h-5 w-5" />
        </div>
        <h2 className="text-[16px] font-semibold text-slate-950">
          {isForbidden ? 'Access Restricted (Server-Enforced RBAC)' : 'Unable to Load Case'}
        </h2>
        <p className="mt-1.5 text-[13px] text-slate-600">{error.message}</p>
        <button
          type="button"
          onClick={() => router.push('/bank/cases')}
          className="mt-5 rounded-full bg-[#0F172A] px-5 py-2 text-[12px] font-semibold text-white"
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
