import type { MoneyMapData } from '../api/client.ts';

interface Props {
  data: MoneyMapData;
}

const ROLE_COLORS: Record<string, { fill: string; stroke: string; badge: string }> = {
  VICTIM: { fill: '#1e293b', stroke: '#38bdf8', badge: '#0284c7' },
  SUSPECT: { fill: '#3b1d2a', stroke: '#fb7185', badge: '#e11d48' },
  INTERMEDIATE: { fill: '#1f2937', stroke: '#f59e0b', badge: '#d97706' },
  CASH: { fill: '#450a0a', stroke: '#ef4444', badge: '#dc2626' },
};

export function MoneyMap({ data }: Props) {
  if (!data.nodes || data.nodes.length === 0) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 text-sm text-slate-400">
        No transfer hops recorded for this case yet.
      </div>
    );
  }

  // Group nodes into columns by role: VICTIM -> INTERMEDIATE -> SUSPECT -> CASH
  const columns: Record<number, typeof data.nodes> = { 0: [], 1: [], 2: [], 3: [] };
  for (const node of data.nodes) {
    if (node.role === 'VICTIM') columns[0].push(node);
    else if (node.role === 'INTERMEDIATE') columns[1].push(node);
    else if (node.role === 'SUSPECT') columns[2].push(node);
    else columns[3].push(node);
  }

  const nonEmptyCols = Object.values(columns).filter((col) => col.length > 0);
  const colWidth = 220;
  const rowHeight = 96;
  const padX = 36;
  const padY = 44;
  const maxRows = Math.max(...nonEmptyCols.map((c) => c.length), 1);
  const width = Math.max(nonEmptyCols.length * colWidth + padX * 2, 560);
  const height = Math.max(maxRows * rowHeight + padY * 2, 180);

  const positions = new Map<string, { x: number; y: number }>();
  nonEmptyCols.forEach((col, cIdx) => {
    const x = padX + cIdx * colWidth + 90;
    const totalColH = col.length * rowHeight;
    const startY = (height - totalColH) / 2 + rowHeight / 2;
    col.forEach((node, rIdx) => {
      positions.set(node.id, { x, y: startY + rIdx * rowHeight });
    });
  });

  return (
    <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950/80 p-3">
      <div className="mb-2 flex items-center justify-between text-xs text-slate-400">
        <span className="font-medium text-slate-200">Money Flow Map (bank-by-bank trace & freezes)</span>
        <div className="flex gap-3">
          <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-sky-400" /> Victim</span>
          <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-amber-400" /> Intermediate</span>
          <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-rose-400" /> Suspect</span>
          <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-emerald-400" /> Frozen</span>
        </div>
      </div>

      <svg viewBox={`0 0 ${width} ${height}`} className="w-full min-w-[540px]" style={{ maxHeight: 340 }}>
        <defs>
          <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="#94a3b8" />
          </marker>
          <marker id="arrowCross" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="#f59e0b" />
          </marker>
        </defs>

        {data.edges.map((edge) => {
          const from = positions.get(edge.from);
          const to = positions.get(edge.to);
          if (!from || !to) return null;
          const x1 = from.x + 76;
          const y1 = from.y;
          const x2 = to.x - 76;
          const y2 = to.y;
          const midX = (x1 + x2) / 2;
          const midY = (y1 + y2) / 2 - 8;
          return (
            <g key={edge.ref}>
              <line
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke={edge.crossBank ? '#f59e0b' : '#64748b'}
                strokeWidth={edge.crossBank ? 2.2 : 1.6}
                strokeDasharray={edge.crossBank ? '5 3' : undefined}
                markerEnd={edge.crossBank ? 'url(#arrowCross)' : 'url(#arrow)'}
              />
              <rect x={midX - 42} y={midY - 12} width={84} height={18} rx={4} fill="#0f172a" opacity={0.92} />
              <text x={midX} y={midY + 1} textAnchor="middle" fill={edge.crossBank ? '#fbbf24' : '#cbd5e1'} fontSize="10" fontWeight="600">
                {edge.amount.toLocaleString()} Tk
              </text>
            </g>
          );
        })}

        {data.nodes.map((node) => {
          const pos = positions.get(node.id);
          if (!pos) return null;
          const style = ROLE_COLORS[node.role] ?? ROLE_COLORS.INTERMEDIATE;
          const isFrozen = node.frozenAmount > 0;
          return (
            <g key={node.id} transform={`translate(${pos.x - 75}, ${pos.y - 30})`}>
              <rect
                width={150}
                height={60}
                rx={10}
                fill={style.fill}
                stroke={isFrozen ? '#34d399' : style.stroke}
                strokeWidth={isFrozen ? 2.5 : 1.5}
              />
              <text x={10} y={20} fill="#f8fafc" fontSize="12" fontWeight="700">
                {node.id}
              </text>
              <text x={140} y={19} textAnchor="end" fill="#94a3b8" fontSize="9" fontWeight="600">
                {node.bank}
              </text>
              <text x={10} y={37} fill="#cbd5e1" fontSize="10">
                {node.role}{node.ownBank ? ' · YOUR BANK' : ''}
              </text>
              {isFrozen && (
                <text x={10} y={51} fill="#34d399" fontSize="10" fontWeight="700">
                  FROZEN: {node.frozenAmount.toLocaleString()} Tk
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
