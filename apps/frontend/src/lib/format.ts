export interface BankMeta {
  id: string;
  name: string;
  shortName: string;
  prefix: string;
  color: string;
  softBg: string;
  textColor: string;
  borderColor: string;
}

export const BANK_META: Record<string, BankMeta> = {
  BCB: {
    id: 'BCB',
    name: 'Byte City Bank',
    shortName: 'Byte City',
    prefix: 'BC-',
    color: '#0B1B3B',
    softBg: '#EEF2FF',
    textColor: '#0B1B3B',
    borderColor: '#C7D2FE',
  },
  DOEL: {
    id: 'DOEL',
    name: 'Doel Wallet',
    shortName: 'Doel',
    prefix: 'DW-',
    color: '#0D9488',
    softBg: '#F0FDFA',
    textColor: '#0F766E',
    borderColor: '#99F6E4',
  },
  NEON: {
    id: 'NEON',
    name: 'Neon Bank',
    shortName: 'Neon',
    prefix: 'NB-',
    color: '#7C3AED',
    softBg: '#F5F3FF',
    textColor: '#6D28D9',
    borderColor: '#DDD6FE',
  },
  OHB: {
    id: 'OHB',
    name: 'Old Harbour Bank',
    shortName: 'Old Harbour',
    prefix: 'OH-',
    color: '#334155',
    softBg: '#F1F5F9',
    textColor: '#334155',
    borderColor: '#CBD5E1',
  },
  SKY: {
    id: 'SKY',
    name: 'Skyline Bank',
    shortName: 'Skyline',
    prefix: 'SK-',
    color: '#0284C7',
    softBg: '#F0F9FF',
    textColor: '#0369A1',
    borderColor: '#BAE6FD',
  },
  CASH: {
    id: 'CASH',
    name: 'Cash Exit',
    shortName: 'Cash',
    prefix: '',
    color: '#DC2626',
    softBg: '#FEF2F2',
    textColor: '#B91C1C',
    borderColor: '#FECACA',
  },
};

export function getBankMeta(bankId: string | null | undefined): BankMeta {
  const key = (bankId ?? 'BCB').toUpperCase();
  return (
    BANK_META[key] ?? {
      id: key,
      name: key,
      shortName: key,
      prefix: '',
      color: '#475569',
      softBg: '#F8FAFC',
      textColor: '#334155',
      borderColor: '#E2E8F0',
    }
  );
}

export function formatTk(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return `৳${Math.round(safe).toLocaleString('en-US')}`;
}

export function formatUsd(cost: number): string {
  const safe = Number.isFinite(cost) ? cost : 0;
  if (safe === 0) return '$0.0000';
  if (safe < 0.01) return `$${safe.toFixed(6)}`;
  return `$${safe.toFixed(4)}`;
}

export function formatShortTime(ts: string | null | undefined): string {
  if (!ts) return '—';
  const dhakaMatch = /T(\d{2}:\d{2})(?::(\d{2}))?/.exec(ts);
  if (dhakaMatch) {
    return dhakaMatch[2] ? `${dhakaMatch[1]}:${dhakaMatch[2]}` : dhakaMatch[1];
  }
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts;
  return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

export function formatDateGroup(ts: string | null | undefined): string {
  if (!ts) return 'Recent';
  const datePart = /^(\d{4}-\d{2}-\d{2})/.exec(ts)?.[1];
  if (!datePart) return 'Recent';
  return datePart;
}

export function safeParseStringArray(json: string | null | undefined): string[] {
  if (!json) return [];
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

export function isSafeHttpUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export type StepPhase = 'Intake' | 'Investigation' | 'Governance' | 'Action' | 'Outcome';

export function classifyStepPhase(kind: string): StepPhase {
  const k = kind.toUpperCase();
  if (k.includes('MESSAGE') || k.includes('ATTACHMENT') || k.includes('CALLER_UPDATE')) return 'Intake';
  if (k.includes('LOOKUP') || k.includes('TRANSFER_SEEN') || k.includes('WATCH')) return 'Investigation';
  if (k.includes('RULE_CHANGE') || k.includes('LLM_REASONING') || k.includes('DOCUMENT')) return 'Governance';
  if (k.includes('CLOSE')) return 'Outcome';
  return 'Action';
}

export function downloadJsonFile(filename: string, payload: unknown): void {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function downloadCsvFile(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number | boolean | null | undefined>>,
): void {
  const escapeCell = (v: string | number | boolean | null | undefined): string => {
    const s = String(v ?? '');
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
