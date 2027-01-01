'use client';

import { useMemo, useRef, useState } from 'react';
import type { MoneyMapData } from '@/api/client';
import { downloadCsvFile, formatShortTime, formatTk, getBankMeta } from '@/lib/format';
import { AppIcon } from './ui/AppIcon';
import { BankLogo } from './ui/BankLogo';
import { BankChip } from './ui/BrandMark';
import { CopyButton } from './ui/CopyButton';

interface Props {
  data: MoneyMapData;
  selectedRef?: string | null;
  onSelectRef?: (ref: string | null) => void;
}

type FilterMode = 'CORE' | 'CROSS' | 'HIGH' | 'ALL';
type ViewMode = 'GRAPH' | 'TABLE';

interface BundledEdge {
  key: string;
  from: string;
  to: string;
  totalAmount: number;
  count: number;
  refs: string[];
  latestAt: string;
  crossBank: boolean;
  isCashIn: boolean;
  isCashOut: boolean;
}

const ROLE_LABELS: Record<string, string> = {
  VICTIM: 'Victim',
  INTERMEDIATE: 'Hop',
  SUSPECT: 'Suspect',
  CASH: 'Cash',
};

/**
 * High-scale Money Map fixing real multi-bank graphs (e.g. 41 nodes / 111 edges):
 * - Smart "Core" filter strips old background transfers while preserving Victim/Suspect/Frozen/OwnBank + latest-day hops
 * - Bundles parallel (from -> to) transfers into single labeled curves
 * - Distinguishes CASH IN vs CASH OUT
 * - Interactive node isolation, zoom controls, Flow Graph <-> Transfer Ledger toggle, CSV export
 */
export function MoneyMap({ data, selectedRef, onSelectRef }: Props) {
  const [filter, setFilter] = useState<FilterMode>('CORE');
  const [view, setView] = useState<ViewMode>('GRAPH');
  const [zoom, setZoom] = useState(1);
  const [focusedNode, setFocusedNode] = useState<string | null>(null);
  const [hoveredBundle, setHoveredBundle] = useState<string | null>(null);
  const [tableSearch, setTableSearch] = useState('');
  const svgRef = useRef<SVGSVGElement | null>(null);

  const handleDownloadSvg = () => {
    const el = svgRef.current;
    if (!el) return;
    const serialized = new XMLSerializer().serializeToString(el);
    const blob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'money-map.svg';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const allNodes = data.nodes ?? [];
  const allEdges = data.edges ?? [];

  // Identify latest transfer date to separate historical background noise from incident hops
  const latestDate = useMemo(() => {
    let best = '';
    for (const e of allEdges) {
      const d = /^(\d{4}-\d{2}-\d{2})/.exec(e.at)?.[1] ?? '';
      if (d > best) best = d;
    }
    return best;
  }, [allEdges]);

  const nodeMap = useMemo(() => new Map(allNodes.map((n) => [n.id, n])), [allNodes]);

  // Filter edges according to selected mode
  const filteredEdges = useMemo(() => {
    if (filter === 'ALL') return allEdges;
    if (filter === 'CROSS') return allEdges.filter((e) => e.crossBank);
    if (filter === 'HIGH') return allEdges.filter((e) => e.amount >= 5000);

    // CORE mode: keep edges between primary nodes (VICTIM, SUSPECT, frozen),
    // own-bank nodes, OR transfers on the latest incident date >= 1,000 Tk
    const isPrimary = (id: string) => {
      const n = nodeMap.get(id);
      if (!n) return false;
      return n.role === 'VICTIM' || n.role === 'SUSPECT' || n.frozenAmount > 0;
    };

    const coreEdges = allEdges.filter((e) => {
      const fromP = isPrimary(e.from);
      const toP = isPrimary(e.to);
      if (fromP && toP) return true;
      if ((fromP || toP) && (e.to === 'CASH' || e.from === 'CASH')) {
        return e.at.startsWith(latestDate) || e.amount >= 5000;
      }
      const fromOwn = nodeMap.get(e.from)?.ownBank;
      const toOwn = nodeMap.get(e.to)?.ownBank;
      if ((fromP || toP) && (fromOwn || toOwn) && latestDate && e.at.startsWith(latestDate)) return true;
      if ((fromP || toP) && latestDate && e.at.startsWith(latestDate)) return true;
      if ((fromP || toP) && e.amount >= 5000) return true;
      return false;
    });

    // Prioritize direct VICTIM<->SUSPECT, frozen-node edges, and latest-date hops so large historical CASH transfers never crowd out the theft hop
    const priorityScore = (e: (typeof allEdges)[number]) => {
      const fromN = nodeMap.get(e.from);
      const toN = nodeMap.get(e.to);
      const fromR = fromN?.role;
      const toR = toN?.role;
      const isDirectVS =
        (fromR === 'VICTIM' && toR === 'SUSPECT') || (fromR === 'SUSPECT' && toR === 'VICTIM');
      const isFrozenEdge = (fromN?.frozenAmount ?? 0) > 0 || (toN?.frozenAmount ?? 0) > 0;
      const isVictimOut = fromR === 'VICTIM' && e.to !== 'CASH';
      const isLatest = latestDate && e.at.startsWith(latestDate);
      return (isDirectVS ? 1000 : 0) + (isFrozenEdge ? 800 : 0) + (isVictimOut ? 500 : 0) + (isLatest ? 200 : 0);
    };

    if (coreEdges.length > 0) {
      return [...coreEdges]
        .sort((a, b) => priorityScore(b) - priorityScore(a) || b.amount - a.amount)
        .slice(0, 14);
    }
    return [...allEdges].sort((a, b) => b.amount - a.amount).slice(0, 10);
  }, [allEdges, filter, latestDate, nodeMap]);

  // Bundle parallel (from -> to) transfers
  const bundles = useMemo<BundledEdge[]>(() => {
    const map = new Map<string, BundledEdge>();
    for (const e of filteredEdges) {
      const key = `${e.from}->${e.to}`;
      const existing = map.get(key);
      if (existing) {
        existing.totalAmount += e.amount;
        existing.count += 1;
        existing.refs.push(e.ref);
        if (e.at > existing.latestAt) existing.latestAt = e.at;
      } else {
        map.set(key, {
          key,
          from: e.from,
          to: e.to,
          totalAmount: e.amount,
          count: 1,
          refs: [e.ref],
          latestAt: e.at,
          crossBank: e.crossBank,
          isCashIn: e.from === 'CASH',
          isCashOut: e.to === 'CASH',
        });
      }
    }
    return [...map.values()];
  }, [filteredEdges]);

  const visibleNodes = useMemo(() => {
    const ids = new Set<string>();
    for (const n of allNodes) {
      if (n.role === 'VICTIM' || n.role === 'SUSPECT' || n.frozenAmount > 0) {
        ids.add(n.id);
      }
    }
    for (const b of bundles) {
      ids.add(b.from);
      ids.add(b.to);
    }
    if (filter === 'ALL') {
      for (const n of allNodes) ids.add(n.id);
    }
    return allNodes.filter((n) => ids.has(n.id));
  }, [allNodes, bundles, filter]);

  // Compute topological BFS depth layers (Cash-In left -> Victim -> Hops -> Suspect -> Cash-Out right)
  const layout = useMemo(() => {
    const colOf = new Map<string, number>();
    const outAdj = new Map<string, string[]>();
    for (const b of bundles) {
      const list = outAdj.get(b.from) ?? [];
      list.push(b.to);
      outAdj.set(b.from, list);
    }

    const victims = visibleNodes.filter((n) => n.role === 'VICTIM');
    const queue: Array<{ id: string; depth: number }> = [];
    for (const v of victims) {
      colOf.set(v.id, 1);
      queue.push({ id: v.id, depth: 1 });
    }

    const MAX_DEPTH = 4;
    while (queue.length > 0) {
      const { id, depth } = queue.shift()!;
      if (depth >= MAX_DEPTH) continue;
      for (const nxt of outAdj.get(id) ?? []) {
        if (nxt === 'CASH') continue;
        if (!colOf.has(nxt)) {
          const nextNode = nodeMap.get(nxt);
          const assigned =
            nextNode?.role === 'SUSPECT' ? Math.max(depth + 1, 2) : depth + 1;
          colOf.set(nxt, Math.min(assigned, MAX_DEPTH));
          queue.push({ id: nxt, depth: Math.min(assigned, MAX_DEPTH) });
        }
      }
    }

    for (const n of visibleNodes) {
      if (n.id === 'CASH') {
        const hasOut = bundles.some((b) => b.to === 'CASH');
        colOf.set('CASH', hasOut ? 4 : 0);
      } else if (!colOf.has(n.id)) {
        colOf.set(n.id, n.role === 'SUSPECT' ? 3 : n.role === 'VICTIM' ? 1 : 2);
      }
    }

    // Group and sort each column (ownBank & frozen first)
    const buckets = new Map<number, typeof visibleNodes>();
    for (const n of visibleNodes) {
      const col = colOf.get(n.id) ?? 2;
      const arr = buckets.get(col) ?? [];
      arr.push(n);
      buckets.set(col, arr);
    }
    const cols = [...buckets.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, list]) =>
        list.sort(
          (a, b) =>
            Number(b.frozenAmount > 0) - Number(a.frozenAmount > 0) ||
            Number(b.role === 'SUSPECT' || b.role === 'VICTIM') -
              Number(a.role === 'SUSPECT' || a.role === 'VICTIM') ||
            Number(b.ownBank) - Number(a.ownBank),
        ),
      );

    const nodeW = 180;
    const nodeH = 74;
    const colGap = 140;
    const rowGap = 32;
    const padX = 40;
    const padY = 82;
    const maxRows = Math.max(...cols.map((c) => c.length), 1);

    const width = Math.max(
      cols.length * nodeW + Math.max(0, cols.length - 1) * colGap + padX * 2,
      680,
    );
    const height = Math.max(maxRows * nodeH + Math.max(0, maxRows - 1) * rowGap + padY * 2, 240);

    const pos = new Map<string, { x: number; y: number }>();
    cols.forEach((col, cIdx) => {
      const x = padX + cIdx * (nodeW + colGap);
      const colH = col.length * nodeH + Math.max(0, col.length - 1) * rowGap;
      const startY = (height - colH) / 2;
      col.forEach((node, rIdx) => {
        pos.set(node.id, { x, y: startY + rIdx * (nodeH + rowGap) });
      });
    });

    return { width, height, nodeW, nodeH, pos };
  }, [bundles, visibleNodes, nodeMap]);

  if (allNodes.length === 0) {
    return (
      <section className="bento-card flex items-center justify-between p-6">
        <div className="flex items-center gap-2.5 text-[14px] font-semibold text-slate-900">
          <AppIcon name="graph" className="h-4 w-4 text-slate-500" />
          <span>Money Map</span>
        </div>
        <span className="text-[12px] text-slate-600">No transfers cached</span>
      </section>
    );
  }

  const totalFrozen = allNodes.reduce((sum, n) => sum + (n.frozenAmount || 0), 0);
  const crossBankHopCount = allEdges.filter((e) => e.crossBank).length;
  const cashExitTotal = allEdges
    .filter((e) => e.to === 'CASH')
    .reduce((sum, e) => sum + Number(e.amount || 0), 0);
  const activeBundleKey = hoveredBundle;
  const isNodeConnected = (id: string) => {
    if (!focusedNode) return true;
    if (id === focusedNode) return true;
    return bundles.some(
      (b) => (b.from === focusedNode && b.to === id) || (b.to === focusedNode && b.from === id),
    );
  };
  const isBundleHighlighted = (b: BundledEdge) => {
    if (activeBundleKey) return b.key === activeBundleKey;
    if (selectedRef) return b.refs.includes(selectedRef);
    if (focusedNode) return b.from === focusedNode || b.to === focusedNode;
    return true;
  };

  const tq = tableSearch.trim().toLowerCase();
  const tableRows = filteredEdges.filter(
    (e) =>
      !tq ||
      `${e.ref} ${e.from} ${e.to} ${e.at} ${e.amount}`.toLowerCase().includes(tq),
  );

  return (
    <section className="bento-card min-w-0 p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <AppIcon name="graph" className="h-4 w-4 text-slate-700" />
          <h3 className="text-[16px] font-semibold tracking-[-0.015em] text-slate-950">
            Money Map
          </h3>
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-slate-700 tabular-nums">
            {visibleNodes.length}/{allNodes.length} accts · {filteredEdges.length}/{allEdges.length} tx
          </span>
          {totalFrozen > 0 && (
            <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-800 ring-1 ring-emerald-200 tabular-nums">
              {formatTk(totalFrozen)} frozen
            </span>
          )}
          {crossBankHopCount > 0 && (
            <span className="rounded-full bg-orange-50 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-orange-800 ring-1 ring-orange-200 tabular-nums">
              {crossBankHopCount} cross-bank
            </span>
          )}
          {cashExitTotal > 0 && (
            <span className="rounded-full bg-rose-50 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-rose-800 ring-1 ring-rose-200 tabular-nums">
              {formatTk(cashExitTotal)} cashed out
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-full bg-slate-100 p-0.5 text-[11px] font-semibold">
            {([
              ['CORE', 'Core'],
              ['CROSS', 'Cross-bank'],
              ['HIGH', '≥ ৳5k'],
              ['ALL', `All (${allNodes.length})`],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setFilter(key);
                  setFocusedNode(null);
                }}
                className={`rounded-full px-3 py-1 transition-colors ${
                  filter === key ? 'bg-[#0F172A] text-white' : 'text-slate-700 hover:text-slate-950'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="inline-flex rounded-full bg-slate-100 p-0.5 text-[11px] font-semibold">
            <button
              type="button"
              onClick={() => setView('GRAPH')}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 transition-colors ${
                view === 'GRAPH' ? 'bg-white text-slate-950 shadow-xs' : 'text-slate-600'
              }`}
            >
              <AppIcon name="graph" className="h-3.5 w-3.5" /> Graph
            </button>
            <button
              type="button"
              onClick={() => setView('TABLE')}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 transition-colors ${
                view === 'TABLE' ? 'bg-white text-slate-950 shadow-xs' : 'text-slate-600'
              }`}
            >
              <AppIcon name="table" className="h-3.5 w-3.5" /> Table
            </button>
          </div>
        </div>
      </div>

      {/* Controls / Active filters */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[11px] font-medium text-slate-600">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#059669]" /> Frozen
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-4 border-t-2 border-dashed border-[#EA580C]" /> Cross-bank
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#DC2626]" /> Cash
          </span>
          {focusedNode && (
            <button
              type="button"
              onClick={() => setFocusedNode(null)}
              className="rounded-full bg-[#0F172A] px-2.5 py-0.5 font-mono text-[10px] font-semibold text-white"
            >
              Node: {focusedNode} ×
            </button>
          )}
          {selectedRef && onSelectRef && (
            <button
              type="button"
              onClick={() => onSelectRef(null)}
              className="rounded-full bg-blue-700 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-white"
            >
              TX: {selectedRef} ×
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {view === 'GRAPH' && (
            <>
              <button
                type="button"
                aria-label="Zoom out"
                onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.15).toFixed(2))))}
                className="flex h-7 w-7 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
              >
                <AppIcon name="zoomOut" className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setZoom(1)}
                className="rounded-full border border-slate-200 bg-white px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-700 tabular-nums hover:bg-slate-100"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                aria-label="Zoom in"
                onClick={() => setZoom((z) => Math.min(1.6, Number((z + 0.15).toFixed(2))))}
                className="flex h-7 w-7 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
              >
                <AppIcon name="zoomIn" className="h-3.5 w-3.5" />
              </button>
            </>
          )}
          {view === 'GRAPH' && (
            <button
              type="button"
              onClick={handleDownloadSvg}
              className="no-print inline-flex h-7 items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-100"
            >
              <AppIcon name="download" className="h-3 w-3" /> SVG
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              downloadCsvFile(
                'money-map-transfers.csv',
                ['ref', 'from', 'to', 'amount', 'cross_bank', 'at'],
                filteredEdges.map((e) => [e.ref, e.from, e.to, e.amount, e.crossBank, e.at]),
              )
            }
            className="no-print inline-flex h-7 items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-100"
          >
            <AppIcon name="download" className="h-3 w-3" /> CSV
          </button>
        </div>
      </div>

      {view === 'GRAPH' ? (
        <div className="max-h-[540px] overflow-auto rounded-[20px] border border-slate-200 bg-[#F8FAFC] p-3 thin-scroll">
          <svg
            ref={svgRef}
            width={zoom === 1 ? undefined : Math.round(layout.width * zoom)}
            height={zoom === 1 ? undefined : Math.round(layout.height * zoom)}
            viewBox={`0 0 ${layout.width} ${layout.height}`}
            className={zoom === 1 ? 'mx-auto block w-full max-h-[460px]' : 'block'}
            role="img"
            aria-label="Money Map"
          >
            <defs>
              <pattern id="mapDots" width="18" height="18" patternUnits="userSpaceOnUse">
                <circle cx="2" cy="2" r="1" fill="#CBD5E1" opacity="0.7" />
              </pattern>
              <filter id="nodeShadow" x="-10%" y="-10%" width="120%" height="135%">
                <feDropShadow dx="0" dy="3" stdDeviation="4" floodColor="#0F172A" floodOpacity="0.08" />
              </filter>
              <marker id="mmArrowSlate" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#475569" />
              </marker>
              <marker id="mmArrowOrange" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#EA580C" />
              </marker>
            </defs>

            <rect x="0" y="0" width={layout.width} height={layout.height} fill="url(#mapDots)" rx="14" />

            {/* Pass 1: Edge paths (always painted behind pills) */}
            {(() => {
              const rendered = bundles
                .map((b, idx) => {
                  const from = layout.pos.get(b.from);
                  const to = layout.pos.get(b.to);
                  if (!from || !to) return null;

                  const lit = isBundleHighlighted(b);
                  const leftToRight = to.x > from.x;
                  const sameCol = to.x === from.x;
                  const colSpan = Math.abs(to.x - from.x) / (layout.nodeW + 140);
                  let d = '';
                  let midX = 0;
                  let midY = 0;

                  if (sameCol) {
                    const startX = from.x + layout.nodeW;
                    const startY = from.y + layout.nodeH / 2;
                    const endX = to.x + layout.nodeW;
                    const endY = to.y + layout.nodeH / 2;
                    const bow = 58 + (idx % 3) * 18;
                    d = `M ${startX} ${startY} C ${startX + bow} ${startY}, ${endX + bow} ${endY}, ${endX} ${endY}`;
                    midX = startX + bow * 0.78;
                    midY = (startY + endY) / 2;
                  } else if (!leftToRight) {
                    // Return/back-edge arcs cleanly underneath the row so it never slashes through node cards
                    const x1 = from.x + layout.nodeW / 2;
                    const y1 = from.y + layout.nodeH;
                    const x2 = to.x + layout.nodeW / 2;
                    const y2 = to.y + layout.nodeH + 2;
                    const drop = 56 + (idx % 3) * 16;
                    d = `M ${x1} ${y1} C ${x1} ${y1 + drop}, ${x2} ${y2 + drop}, ${x2} ${y2}`;
                    midX = (x1 + x2) / 2;
                    midY = (y1 + y2) / 2 + drop * 0.75;
                  } else if (colSpan > 1.25) {
                    // Forward edge jumping over an intermediate column arcs cleanly above nodes
                    const x1 = from.x + layout.nodeW / 2;
                    const y1 = from.y;
                    const x2 = to.x + layout.nodeW / 2;
                    const y2 = to.y - 2;
                    const lift = 58 + (idx % 3) * 16;
                    d = `M ${x1} ${y1} C ${x1} ${y1 - lift}, ${x2} ${y2 - lift}, ${x2} ${y2}`;
                    midX = (x1 + x2) / 2;
                    midY = (y1 + y2) / 2 - lift * 0.75;
                  } else {
                    const x1 = from.x + layout.nodeW;
                    const y1 = from.y + layout.nodeH / 2;
                    const x2 = to.x - 2;
                    const y2 = to.y + layout.nodeH / 2;
                    const curve = Math.abs(x2 - x1) * 0.45;
                    const cx1 = x1 + curve;
                    const cx2 = x2 - curve;
                    d = `M ${x1} ${y1} C ${cx1} ${y1}, ${cx2} ${y2}, ${x2} ${y2}`;
                    const t = 0.5 + (bundles.length > 6 ? ((idx % 3) - 1) * 0.14 : 0);
                    const mt = 1 - t;
                    midX = mt * mt * mt * x1 + 3 * mt * mt * t * cx1 + 3 * mt * t * t * cx2 + t * t * t * x2;
                    midY = mt * mt * mt * y1 + 3 * mt * mt * t * y1 + 3 * mt * t * t * y2 + t * t * t * y2 - 2;
                  }

                  return { b, d, midX, midY, lit };
                })
                .filter((x): x is NonNullable<typeof x> => x !== null);

              return (
                <>
                  {rendered.map(({ b, d, lit }) => {
                    const primaryRef = b.refs[0];
                    return (
                      <path
                        key={`p-${b.key}`}
                        d={d}
                        fill="none"
                        stroke={b.crossBank ? '#EA580C' : '#475569'}
                        strokeWidth={b.key === hoveredBundle ? 3.2 : b.count > 1 ? 2.6 : 1.8}
                        strokeDasharray={b.crossBank ? '6 4' : undefined}
                        opacity={lit ? 1 : 0.16}
                        markerEnd={b.crossBank ? 'url(#mmArrowOrange)' : 'url(#mmArrowSlate)'}
                        className="cursor-pointer"
                        onMouseEnter={() => setHoveredBundle(b.key)}
                        onMouseLeave={() => setHoveredBundle(null)}
                        onClick={() => onSelectRef?.(selectedRef === primaryRef ? null : primaryRef)}
                      />
                    );
                  })}
                  {rendered.map(({ b, midX, midY, lit }) => {
                    if (!lit) return null;
                    if (filter === 'ALL' && b.key !== hoveredBundle && bundles.length > 28) return null;
                    const primaryRef = b.refs[0];
                    const subLabel =
                      b.count > 1
                        ? `${b.count} tx · ${b.isCashIn ? 'CASH IN' : b.isCashOut ? 'CASH OUT' : formatShortTime(b.latestAt)}`
                        : `${primaryRef} · ${b.isCashIn ? 'CASH IN' : b.isCashOut ? 'CASH OUT' : formatShortTime(b.latestAt)}`;
                    return (
                      <g
                        key={`l-${b.key}`}
                        transform={`translate(${midX}, ${midY})`}
                        className="cursor-pointer"
                        onMouseEnter={() => setHoveredBundle(b.key)}
                        onMouseLeave={() => setHoveredBundle(null)}
                        onClick={() => onSelectRef?.(selectedRef === primaryRef ? null : primaryRef)}
                      >
                        <rect
                          x={-58}
                          y={-15}
                          width={116}
                          height={30}
                          rx={15}
                          fill={b.key === hoveredBundle ? '#0F172A' : '#FFFFFF'}
                          stroke={b.crossBank ? '#FB923C' : '#CBD5E1'}
                          strokeWidth={1.2}
                          filter="url(#nodeShadow)"
                        />
                        <text
                          x={0}
                          y={-1}
                          textAnchor="middle"
                          fill={b.key === hoveredBundle ? '#FFFFFF' : b.crossBank ? '#9A3412' : '#0F172A'}
                          fontSize="10"
                          fontWeight="700"
                          style={{ fontFamily: 'var(--font-mono)' }}
                        >
                          {formatTk(b.totalAmount)}
                        </text>
                        <text
                          x={0}
                          y={10}
                          textAnchor="middle"
                          fill={b.key === hoveredBundle ? '#CBD5E1' : '#475569'}
                          fontSize="8.2"
                          style={{ fontFamily: 'var(--font-mono)' }}
                        >
                          {subLabel}
                        </text>
                      </g>
                    );
                  })}
                </>
              );
            })()}

            {/* Nodes */}
            {visibleNodes.map((node) => {
              const p = layout.pos.get(node.id);
              if (!p) return null;
              const bank = getBankMeta(node.bank);
              const isFrozen = node.frozenAmount > 0;
              const isSelected = focusedNode === node.id;
              const lit = isNodeConnected(node.id);
              const strokeColor = isSelected
                ? '#0F172A'
                : isFrozen
                  ? '#059669'
                  : node.role === 'CASH'
                    ? '#DC2626'
                    : bank.borderColor;

              return (
                <g
                  key={node.id}
                  transform={`translate(${p.x}, ${p.y})`}
                  opacity={lit ? 1 : 0.25}
                  className="cursor-pointer"
                  onClick={() => setFocusedNode((cur) => (cur === node.id ? null : node.id))}
                >
                  <rect
                    width={layout.nodeW}
                    height={layout.nodeH}
                    rx={16}
                    fill="#FFFFFF"
                    stroke={strokeColor}
                    strokeWidth={isSelected || isFrozen ? 2.5 : 1.5}
                    filter="url(#nodeShadow)"
                  />
                  <rect x={10} y={13} width={22} height={22} rx={7} fill={bank.color} />
                  <g transform="translate(14, 17)" style={{ color: '#FFFFFF' }}>
                    <BankLogo bankId={node.bank} size={14} className="" />
                  </g>

                  <text
                    x={38}
                    y={26}
                    fill="#0F172A"
                    fontSize="11.5"
                    fontWeight="700"
                    style={{ fontFamily: 'var(--font-mono)' }}
                  >
                    {node.id}
                  </text>

                  <rect x={layout.nodeW - 52} y={13} width={42} height={18} rx={9} fill={bank.softBg} />
                  <text x={layout.nodeW - 31} y={25} textAnchor="middle" fill={bank.textColor} fontSize="8.5" fontWeight="700">
                    {node.bank}
                  </text>

                  <text x={38} y={42} fill="#475569" fontSize="9.5" fontWeight="600">
                    {ROLE_LABELS[node.role] ?? node.role}
                    {node.role !== 'CASH' ? (node.ownBank ? ' · Own' : ' · Ext') : ''}
                  </text>

                  {isFrozen ? (
                    <g transform="translate(22, 50)">
                      <rect width={layout.nodeW - 34} height={17} rx={8.5} fill="#ECFDF5" />
                      <text
                        x={(layout.nodeW - 34) / 2}
                        y={11.5}
                        textAnchor="middle"
                        fill="#065F46"
                        fontSize="9.5"
                        fontWeight="700"
                        style={{ fontFamily: 'var(--font-mono)' }}
                      >
                        {formatTk(node.frozenAmount)}
                      </text>
                    </g>
                  ) : (
                    <text x={22} y={62} fill="#64748B" fontSize="9.5">
                      {node.role === 'CASH' ? 'Exit / Source' : 'Unfrozen'}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="relative w-full sm:w-64">
            <AppIcon
              name="search"
              className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-500"
            />
            <input
              type="search"
              value={tableSearch}
              onChange={(e) => setTableSearch(e.target.value)}
              placeholder="Search TX, account..."
              spellCheck={false}
              className="w-full rounded-full border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-4 text-[12px] text-slate-900 placeholder:text-slate-500 focus:border-slate-900 focus:bg-white focus:outline-none"
            />
          </div>
          <div className="max-h-[420px] overflow-auto rounded-2xl border border-slate-200 thin-scroll">
            <table className="w-full text-left text-[12px]">
              <thead className="sticky top-0 bg-slate-50 text-[11px] font-semibold text-slate-600">
                <tr>
                  <th className="px-3.5 py-2.5">Ref</th>
                  <th className="px-3.5 py-2.5">From</th>
                  <th className="px-3.5 py-2.5">To</th>
                  <th className="px-3.5 py-2.5">Type</th>
                  <th className="px-3.5 py-2.5">Time</th>
                  <th className="px-3.5 py-2.5 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {tableRows.map((e) => (
                  <tr
                    key={e.ref}
                    onClick={() => onSelectRef?.(selectedRef === e.ref ? null : e.ref)}
                    className={`cursor-pointer hover:bg-slate-50 ${
                      selectedRef === e.ref ? 'bg-blue-50' : ''
                    }`}
                  >
                    <td className="px-3.5 py-2.5 font-mono font-semibold text-slate-900">
                      <span className="inline-flex items-center gap-1">
                        {e.ref}
                        <CopyButton value={e.ref} />
                      </span>
                    </td>
                    <td className="px-3.5 py-2.5 font-mono text-slate-700">{e.from}</td>
                    <td className="px-3.5 py-2.5 font-mono text-slate-700">{e.to}</td>
                    <td className="px-3.5 py-2.5">
                      {e.crossBank ? (
                        <span className="rounded-full bg-orange-100 px-2 py-0.5 text-[10px] font-semibold text-orange-800">
                          Cross-bank
                        </span>
                      ) : (
                        <BankChip bankId={nodeMap.get(e.from)?.bank ?? 'BCB'} />
                      )}
                    </td>
                    <td className="px-3.5 py-2.5 font-mono text-[11px] text-slate-600">
                      {e.at.slice(0, 16).replace('T', ' ')}
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-mono font-bold text-slate-950 tabular-nums">
                      {formatTk(e.amount)}
                    </td>
                  </tr>
                ))}
                {tableRows.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-500">
                      No matching transfers
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
