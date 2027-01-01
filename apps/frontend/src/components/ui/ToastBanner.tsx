'use client';

import { AppIcon } from './AppIcon';

interface ToastBannerProps {
  message: string | null;
  tone?: 'error' | 'success';
  onDismiss: () => void;
}

export function ToastBanner({ message, tone = 'error', onDismiss }: ToastBannerProps) {
  if (!message) return null;
  const isError = tone === 'error';

  return (
    <div
      role="status"
      aria-live="polite"
      className={`mb-4 flex items-center justify-between gap-3 rounded-2xl border px-4 py-2.5 text-[13px] font-medium shadow-xs ${
        isError
          ? 'border-rose-200 bg-rose-50 text-rose-800'
          : 'border-emerald-200 bg-emerald-50 text-emerald-800'
      }`}
    >
      <div className="flex items-center gap-2">
        <AppIcon
          name={isError ? 'danger' : 'checkCircle'}
          className={`h-4 w-4 shrink-0 ${isError ? 'text-rose-600' : 'text-emerald-600'}`}
        />
        <span>{message}</span>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss"
        className="rounded-full p-1 transition-colors hover:bg-black/5"
      >
        <AppIcon name="close" className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
