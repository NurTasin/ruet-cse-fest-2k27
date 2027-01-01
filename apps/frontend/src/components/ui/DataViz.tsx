'use client';

import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { AppIcon } from './AppIcon';

export type StageTone = 'indigo' | 'blue' | 'green' | 'amber' | 'navy';

export interface FunnelStage {
  label: string;
  subLabel: string;
  count: number;
  tone?: StageTone;
}

const STAGE_THEME: Record<
  StageTone,
  {
    hatch: string;
    solid: string;
    halo: string;
    text: string;
  }
> = {
  indigo: {
    hatch: 'hatch-col-indigo',
    solid: 'bg-gradient-to-b from-[#3730A3] via-[#4F46E5] to-[#6366F1] shadow-[0_8px_24px_-6px_rgba(79,70,229,0.45)]',
    halo: 'from-indigo-100/85 via-indigo-50/45 to-transparent',
    text: 'text-indigo-700',
  },
  blue: {
    hatch: 'hatch-blue-soft',
    solid: 'bg-gradient-to-b from-[#0B3AC9] via-[#1D4ED8] to-[#3B82F6] shadow-[0_8px_24px_-6px_rgba(29,78,216,0.5)]',
    halo: 'from-blue-100/80 via-blue-50/45 to-transparent',
    text: 'text-blue-700',
  },
  green: {
    hatch: 'hatch-col-green',
    solid: 'bg-gradient-to-b from-[#047857] via-[#059669] to-[#10B981] shadow-[0_8px_24px_-6px_rgba(5,150,105,0.48)]',
    halo: 'from-emerald-100/85 via-emerald-50/45 to-transparent',
    text: 'text-emerald-700',
  },
  amber: {
    hatch: 'hatch-col-amber',
    solid: 'bg-gradient-to-b from-[#B45309] via-[#D97706] to-[#F59E0B] shadow-[0_8px_24px_-6px_rgba(217,119,6,0.45)]',
    halo: 'from-amber-100/85 via-amber-50/45 to-transparent',
    text: 'text-amber-700',
  },
  navy: {
    hatch: 'hatch-col-navy',
    solid: 'bg-gradient-to-b from-[#0B1B3B] via-[#1E293B] to-[#475569] shadow-[0_8px_24px_-6px_rgba(11,27,59,0.45)]',
    halo: 'from-slate-200/80 via-slate-100/45 to-transparent',
    text: 'text-slate-900',
  },
};

interface HatchedColumnFunnelProps {
  title: string;
  stages: FunnelStage[];
  activeIdx?: number;
  baselineIdx?: number;
  onSelectStage?: (idx: number) => void;
  explorePrompt?: {
    query: string;
    onQueryChange: (val: string) => void;
    suggestions: Array<{ label: string; token: string }>;
    onApplyToken: (token: string) => void;
    placeholder?: string;
  };
}

export function HatchedColumnFunnel({
  title,
  stages,
  activeIdx: controlledIdx,
  baselineIdx = 0,
  onSelectStage,
  explorePrompt,
}: HatchedColumnFunnelProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [scale, setScale] = useState<'sqrt' | 'linear'>('sqrt');

  const maxVal = Math.max(...stages.map((s) => s.count), 1);
  const focusIdx =
    hoveredIdx ?? controlledIdx ?? Math.min(2, Math.max(0, stages.length - 1));
  const focused = stages[focusIdx];
  const baseStage = stages[baselineIdx] ?? stages[0];
  const showVsBase = Boolean(baseStage && focused && focusIdx > baselineIdx && baseStage.count > 0);
  const basePct = showVsBase && baseStage && focused ? Math.round((focused.count / baseStage.count) * 100) : null;

  const getBarHeight = (count: number): number => {
    if (count <= 0) return 8;
    const ratio = scale === 'sqrt' ? Math.sqrt(count) / Math.sqrt(maxVal) : count / maxVal;
    return Math.max(18, Math.round(ratio * 100));
  };

  return (
    <section className="bento-card relative flex min-w-0 flex-col justify-between overflow-hidden p-6">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[16px] font-semibold tracking-[-0.015em] text-slate-900">{title}</h2>
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-full bg-slate-100 p-0.5 text-[10px] font-semibold">
            {(['sqrt', 'linear'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setScale(mode)}
                className={`rounded-full px-2.5 py-1 capitalize transition-colors ${
                  scale === mode ? 'bg-[#0F172A] text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
          <span className="inline-flex h-7 items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 text-[11px] font-semibold text-emerald-800">
            <AppIcon name="pulse" className="h-3 w-3 text-emerald-600" />
            Live
          </span>
        </div>
      </div>

      <div className="relative mb-2 grid grid-cols-5 gap-2">
        {stages.map((stage, idx) => {
          const isFocus = idx === focusIdx;
          const theme = STAGE_THEME[stage.tone ?? 'blue'];
          return (
            <button
              key={stage.label}
              type="button"
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              onFocus={() => setHoveredIdx(idx)}
              onClick={() => onSelectStage?.(idx)}
              className="group flex min-w-0 flex-col items-start rounded-xl px-1.5 py-1 text-left transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/25"
            >
              <span
                className={`w-full truncate text-[11px] font-semibold transition-colors ${
                  isFocus ? 'text-slate-950' : 'text-slate-600 group-hover:text-slate-900'
                }`}
              >
                {stage.label}
              </span>
              <span
                className={`mt-0.5 text-[22px] font-semibold leading-tight tracking-[-0.03em] tabular-nums transition-colors ${
                  isFocus ? theme.text : 'text-slate-500 group-hover:text-slate-900'
                }`}
              >
                {stage.count.toLocaleString()}
              </span>
            </button>
          );
        })}
      </div>

      <div className="relative mb-3 grid grid-cols-5 gap-2">
        <div
          className="col-span-5 flex items-center"
          style={{
            justifyContent:
              focusIdx <= 0 ? 'flex-start' : focusIdx >= 4 ? 'flex-end' : 'center',
            paddingLeft: focusIdx === 1 ? '10%' : focusIdx === 3 ? '36%' : undefined,
            paddingRight: focusIdx === 1 ? '36%' : focusIdx === 3 ? '10%' : undefined,
          }}
        >
          {focused && (
            <div className="inline-flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-[11px] text-slate-700 shadow-[0_6px_18px_rgba(15,23,42,0.09)]">
              <span className="font-bold text-slate-950 tabular-nums">
                {focused.count.toLocaleString()}
              </span>
              <span>{focused.subLabel}</span>
              {basePct !== null && baseStage && (
                <>
                  <span className="text-slate-300">|</span>
                  <span className={`font-semibold tabular-nums ${STAGE_THEME[focused.tone ?? 'blue'].text}`}>
                    {basePct}% of {baseStage.label}
                  </span>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="relative grid h-[168px] grid-cols-5 items-end gap-2.5 px-1 pb-2">
        {stages.map((stage, idx) => {
          const isFocus = idx === focusIdx;
          const theme = STAGE_THEME[stage.tone ?? 'blue'];
          const heightPct = getBarHeight(stage.count);
          return (
            <button
              key={stage.label}
              type="button"
              aria-label={`${stage.label}: ${stage.count}`}
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              onClick={() => onSelectStage?.(idx)}
              className="group relative flex h-full w-full flex-col justify-end rounded-t-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/25"
            >
              {isFocus && (
                <div
                  className={`pointer-events-none absolute inset-0 rounded-2xl bg-gradient-to-b ${theme.halo}`}
                  aria-hidden="true"
                />
              )}
              <div
                className={`relative w-full rounded-t-[10px] transition-transform duration-300 ${
                  isFocus ? theme.solid : `${theme.hatch} opacity-85 group-hover:opacity-100`
                }`}
                style={{ height: `${heightPct}%` }}
              >
                <div className="mx-auto mt-1.5 h-1 w-7 rounded-full bg-white/85" aria-hidden="true" />
              </div>
            </button>
          );
        })}
      </div>

      {explorePrompt && (
        <div className="explore-glass -mx-2 mt-2 rounded-[20px] border border-blue-300/70 p-2.5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-800">
              <AppIcon name="sparkle" className="h-3.5 w-3.5 text-blue-700" />
              <span>Quick filter</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {explorePrompt.suggestions.map((sug) => (
                <button
                  key={sug.token}
                  type="button"
                  onClick={() => explorePrompt.onApplyToken(sug.token)}
                  className="rounded-full border border-orange-200 bg-orange-100 px-2.5 py-0.5 text-[10px] font-bold text-orange-800 transition-colors hover:bg-orange-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
                >
                  {sug.label}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-2 rounded-2xl border border-white bg-white px-3.5 py-2 shadow-xs">
            <AppIcon name="search" className="h-3.5 w-3.5 shrink-0 text-slate-500" />
            <input
              type="text"
              value={explorePrompt.query}
              onChange={(e) => explorePrompt.onQueryChange(e.target.value)}
              placeholder={explorePrompt.placeholder ?? 'Case, account, bank'}
              aria-label="Filter"
              spellCheck={false}
              className="w-full bg-transparent text-[13px] text-slate-900 placeholder:text-slate-500 focus:outline-none"
            />
            {explorePrompt.query && (
              <button
                type="button"
                onClick={() => explorePrompt.onQueryChange('')}
                aria-label="Clear"
                className="rounded-full p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <AppIcon name="close" className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

export interface VolumeStripItem {
  label: string;
  displayValue: string;
  pct: number;
  tone: 'green' | 'blue' | 'pink' | 'orange' | 'amber' | 'rose';
}

interface HatchedVolumeCardProps {
  title: string;
  heroValue: string;
  badgeText?: string;
  badgeTone?: 'green' | 'amber' | 'slate';
  items: VolumeStripItem[];
  footnote?: string;
}

export function HatchedVolumeCard({
  title,
  heroValue,
  badgeText,
  badgeTone = 'green',
  items,
  footnote,
}: HatchedVolumeCardProps) {
  const barClass: Record<VolumeStripItem['tone'], string> = {
    green: 'hatch-green',
    blue: 'hatch-blue',
    pink: 'hatch-pink',
    orange: 'hatch-orange',
    amber: 'hatch-amber',
    rose: 'hatch-rose',
  };
  const badgeClass =
    badgeTone === 'amber'
      ? 'border-amber-300 bg-amber-50 text-amber-900'
      : badgeTone === 'slate'
        ? 'border-slate-300 bg-slate-100 text-slate-700'
        : 'border-emerald-300 bg-emerald-50 text-emerald-800';

  return (
    <section className="bento-card flex h-full min-w-0 flex-col justify-between p-6">
      <div>
        <div className="flex items-center justify-between">
          <h2 className="text-[16px] font-semibold tracking-[-0.015em] text-slate-900">{title}</h2>
          <AppIcon name="chartUp" className="h-4 w-4 text-slate-500" />
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <span className="text-[36px] font-semibold leading-none tracking-[-0.04em] text-slate-950 tabular-nums">
            {heroValue}
          </span>
          {badgeText && (
            <span className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold tabular-nums ${badgeClass}`}>
              {badgeText}
            </span>
          )}
        </div>
      </div>

      <div className="mt-6 space-y-4">
        {items.map((item) => {
          const width = item.pct <= 0 ? 0 : Math.min(100, Math.max(4, item.pct));
          return (
            <div key={item.label}>
              <div className="mb-1.5 flex items-center justify-between text-[13px]">
                <span className="font-medium text-slate-600">{item.label}</span>
                <span className="font-semibold text-slate-950 tabular-nums">{item.displayValue}</span>
              </div>
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                <div className={`h-full rounded-full ${barClass[item.tone]}`} style={{ width: `${width}%` }} />
              </div>
            </div>
          );
        })}
      </div>

      {footnote && <p className="mt-4 font-mono text-[11px] font-medium text-slate-600">{footnote}</p>}
    </section>
  );
}

interface HatchedLimitBarProps {
  label: string;
  usedText: string;
  pct: number;
  tone?: 'orange' | 'blue' | 'green';
}

export function HatchedLimitBar({ label, usedText, pct, tone = 'blue' }: HatchedLimitBarProps) {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  const fillClass =
    tone === 'orange'
      ? 'bg-gradient-to-r from-[#C2410C] to-[#F97316]'
      : tone === 'green'
        ? 'bg-gradient-to-r from-[#047857] to-[#10B981]'
        : 'bg-gradient-to-r from-[#1D4ED8] to-[#3B82F6]';

  return (
    <div className="min-w-0 flex-1">
      <div className="hatch-track relative h-9 w-full overflow-hidden rounded-[12px]">
        <div
          className={`flex h-full min-w-[52px] items-center justify-end rounded-[12px] px-1.5 ${fillClass}`}
          style={{ width: clamped === 0 ? '52px' : `${Math.max(16, clamped)}%` }}
        >
          <span className="rounded-[7px] bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-950 shadow-xs tabular-nums">
            {clamped}%
          </span>
        </div>
      </div>
      <div className="mt-2 flex items-center justify-between gap-2 text-[12px]">
        <span className="truncate font-medium text-slate-700">{label}</span>
        <span className="shrink-0 font-semibold text-slate-950 tabular-nums">{usedText}</span>
      </div>
    </div>
  );
}

interface DotMatrixSparklineProps {
  title: string;
  value: string;
  deltaText: string;
  deltaLabel?: string;
  buckets: Array<{ label: string; count: number }>;
  tone?: 'green' | 'blue';
}

export function DotMatrixSparkline({
  title,
  value,
  deltaText,
  deltaLabel = 'state',
  buckets,
  tone = 'green',
}: DotMatrixSparklineProps) {
  const safeBuckets = buckets.length > 0 ? buckets : [{ label: '—', count: 0 }];
  const maxCount = Math.max(...safeBuckets.map((b) => b.count), 1);
  const peakIdx = safeBuckets.reduce((best, cur, i, arr) => (cur.count > arr[best].count ? i : best), 0);
  const peakBucket = safeBuckets[peakIdx];
  const colorMain = tone === 'blue' ? '#1D4ED8' : '#047857';
  const colorMid = tone === 'blue' ? '#3B82F6' : '#10B981';
  const colorSoft = tone === 'blue' ? '#93C5FD' : '#6EE7B7';

  return (
    <section className="bento-card flex min-w-0 flex-col justify-between px-6 py-5">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-slate-900">{title}</h3>
        <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700">
          {peakBucket?.label ?? '—'}
        </span>
      </div>

      <div className="flex items-end justify-between gap-4">
        <span className="text-[32px] font-semibold leading-none tracking-[-0.04em] text-slate-950 tabular-nums">
          {value}
        </span>

        <div className="flex flex-1 items-end justify-center gap-1.5" aria-hidden="true">
          {safeBuckets.slice(-10).map((b, i) => {
            const dots = b.count === 0 ? 1 : Math.min(5, Math.max(1, Math.round((b.count / maxCount) * 5)));
            const isPeak = b === peakBucket && b.count > 0;
            return (
              <div key={`${b.label}-${i}`} className="flex flex-col-reverse gap-[3px]" title={`${b.label}: ${b.count}`}>
                {Array.from({ length: dots }).map((_, d) => (
                  <span
                    key={d}
                    className="h-[7px] w-[7px] rounded-full"
                    style={{
                      backgroundColor: isPeak ? colorMain : d >= dots - 1 ? colorMid : colorSoft,
                    }}
                  />
                ))}
              </div>
            );
          })}
        </div>

        <div className="text-right">
          <div className="text-[10px] font-medium text-slate-600">{deltaLabel}</div>
          <div className="text-[14px] font-bold text-slate-950 tabular-nums">{deltaText}</div>
        </div>
      </div>
    </section>
  );
}

export interface MatrixCell {
  id: string;
  label: string;
  state: 'done' | 'active' | 'risk' | 'empty';
}

interface CheckMatrixCardProps {
  title: string;
  count: string;
  cells: MatrixCell[];
  onCellClick?: (id: string) => void;
}

export function CheckMatrixCard({ title, count, cells, onCellClick }: CheckMatrixCardProps) {
  const padded: MatrixCell[] = [...cells.slice(0, 21)];
  while (padded.length < 21) {
    padded.push({ id: `empty-${padded.length}`, label: 'Empty', state: 'empty' });
  }

  return (
    <section className="bento-card p-6">
      <div className="mb-4 flex items-center justify-between gap-2">
        <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-slate-900">{title}</h3>
        <div className="flex items-center gap-3 text-[11px] font-medium text-slate-700">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-xs bg-[#1D4ED8]" /> Closed
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-xs bg-[#D97706]" /> Open
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-xs bg-[#DC2626]" /> Risk
          </span>
        </div>
      </div>

      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="text-[36px] font-semibold leading-none tracking-[-0.04em] text-slate-950 tabular-nums">
          {count}
        </div>

        <div className="grid grid-cols-7 gap-1.5">
          {padded.map((cell) => {
            const clickable = cell.state !== 'empty' && Boolean(onCellClick);
            const cls =
              cell.state === 'done'
                ? 'bg-[#1D4ED8] text-white'
                : cell.state === 'risk'
                  ? 'bg-[#DC2626] text-white'
                  : cell.state === 'active'
                    ? 'bg-[#F59E0B] text-slate-950'
                    : 'bg-slate-100 text-transparent';
            return (
              <button
                key={cell.id}
                type="button"
                disabled={!clickable}
                title={cell.label}
                aria-label={cell.label}
                onClick={() => clickable && onCellClick?.(cell.id)}
                className={`flex h-6 w-6 items-center justify-center rounded-[7px] transition-transform ${cls} ${
                  clickable ? 'cursor-pointer hover:scale-110' : 'cursor-default'
                }`}
              >
                {cell.state !== 'empty' && <AppIcon name="check" className="h-3.5 w-3.5" />}
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}

export interface InsightSlide {
  badge: string;
  headline: string;
  title: string;
}

interface IridescentInsightCardProps {
  slides: InsightSlide[];
  intervalMs?: number;
}

export function IridescentInsightCard({
  slides,
  intervalMs = 3800,
}: IridescentInsightCardProps) {
  const [idx, setIdx] = useState(0);
  const [hovered, setHovered] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const pointerStartX = useRef<number | null>(null);
  const wheelLockRef = useRef(0);

  const safeSlides =
    slides.length > 0 ? slides : [{ badge: 'Metrics', headline: '—', title: 'No data' }];
  const activeIdx = idx % safeSlides.length;
  const isPlaying = safeSlides.length > 1 && !hovered;

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    if (!isPlaying) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        setIdx((n) => (n + 1) % safeSlides.length);
      }
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [isPlaying, intervalMs, safeSlides.length, activeIdx]);

  const goNext = () => setIdx((n) => (n + 1) % safeSlides.length);
  const goPrev = () => setIdx((n) => (n - 1 + safeSlides.length) % safeSlides.length);

  const handlePointerDown = (e: PointerEvent<HTMLElement>) => {
    pointerStartX.current = e.clientX;
  };
  const handlePointerUp = (e: PointerEvent<HTMLElement>) => {
    if (pointerStartX.current === null || safeSlides.length < 2) return;
    const delta = e.clientX - pointerStartX.current;
    pointerStartX.current = null;
    if (Math.abs(delta) < 32) return;
    if (delta < 0) goNext();
    else goPrev();
  };

  const handleWheel = (e: React.WheelEvent<HTMLElement>) => {
    if (safeSlides.length < 2) return;
    const absX = Math.abs(e.deltaX);
    const absY = Math.abs(e.deltaY);
    if (absX < 18 && absY < 28) return;
    const now = Date.now();
    if (now - wheelLockRef.current < 450) return;
    wheelLockRef.current = now;
    if ((absX >= absY ? e.deltaX : e.deltaY) > 0) goNext();
    else goPrev();
  };

  return (
    <section
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onWheel={handleWheel}
      className="glass-insight relative flex min-h-[218px] select-none flex-col justify-between overflow-hidden rounded-[24px] p-6 text-white shadow-[0_16px_36px_-14px_rgba(11,27,59,0.55)]"
      aria-roledescription="carousel"
      aria-label="Key metrics"
    >
      <div
        className="pointer-events-none absolute -right-6 -top-10 h-44 w-44 rotate-[28deg] rounded-[28px] border-[10px] border-white/15"
        aria-hidden="true"
      />

      <div className="relative flex items-center justify-between">
        <div className="min-w-0 flex-1 overflow-hidden">
          <div
            className={`flex ${reducedMotion ? '' : 'transition-transform duration-500 ease-out'}`}
            style={{ transform: `translateX(-${activeIdx * 100}%)` }}
          >
            {safeSlides.map((slide, i) => (
              <div key={i} className="w-full shrink-0">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/35 bg-slate-950/30 px-3 py-1 text-[11px] font-semibold backdrop-blur-sm">
                  <AppIcon name="bolt" className="h-3.5 w-3.5 text-amber-300" />
                  {slide.badge}
                </span>
              </div>
            ))}
          </div>
        </div>
        {safeSlides.length > 1 && (
          <button
            type="button"
            aria-label="Next insight"
            onClick={goNext}
            className="ml-2 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/40 bg-slate-950/35 text-white backdrop-blur-sm transition-colors hover:bg-slate-950/55"
          >
            <AppIcon name="arrowRight" className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      <div className="relative my-4 overflow-hidden">
        <div
          className={`flex ${reducedMotion ? '' : 'transition-transform duration-500 ease-out'}`}
          style={{ transform: `translateX(-${activeIdx * 100}%)` }}
        >
          {safeSlides.map((slide, i) => (
            <div key={i} className="w-full shrink-0 pr-2">
              <div className="text-[48px] font-semibold leading-none tracking-[-0.04em] text-white tabular-nums">
                {slide.headline}
              </div>
              <h3 className="mt-2.5 text-[14px] font-medium leading-snug text-slate-100">
                {slide.title}
              </h3>
            </div>
          ))}
        </div>
      </div>

      <div className="relative flex gap-2">
        {safeSlides.map((_, i) => {
          const isActive = i === activeIdx;
          return (
            <button
              key={i}
              type="button"
              aria-label={`Slide ${i + 1}`}
              aria-current={isActive ? 'true' : undefined}
              onClick={() => setIdx(i)}
              className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-white/30 transition-colors hover:bg-white/45"
            >
              {isActive && (
                <span
                  key={`p-${activeIdx}-${hovered ? 'paused' : 'run'}`}
                  className={`block h-full w-full rounded-full bg-white ${
                    isPlaying && !reducedMotion ? 'insight-progress-fill' : ''
                  }`}
                  style={{ '--insight-duration': `${intervalMs}ms` } as CSSProperties}
                />
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}
