'use client';

import type { ReactNode } from 'react';
import { isSafeHttpUrl } from '@/lib/format';

interface MarkdownViewProps {
  content: string;
  className?: string;
}

/**
 * Pure-React, XSS-safe Markdown renderer (zero dangerouslySetInnerHTML, zero external deps).
 * Supports headings, GFM pipe tables, bullet/numbered lists, blockquotes, horizontal rules,
 * fenced code blocks, bold/italic/inline-code, and http(s) links.
 */
function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const tokenRe =
    /(\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|\[[^\]]+\]\([^)]+\)|(?<!\*)\*[^*\n]+\*(?!\*))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const tok = match[0];
    const k = `${keyPrefix}-${idx++}`;

    if ((tok.startsWith('**') && tok.endsWith('**')) || (tok.startsWith('__') && tok.endsWith('__'))) {
      nodes.push(
        <strong key={k} className="font-semibold text-slate-950">
          {renderInline(tok.slice(2, -2), k)}
        </strong>,
      );
    } else if (tok.startsWith('`') && tok.endsWith('`')) {
      nodes.push(
        <code
          key={k}
          className="rounded-md bg-slate-200/75 px-1.5 py-0.5 font-mono text-[12px] font-medium text-slate-900"
        >
          {tok.slice(1, -1)}
        </code>,
      );
    } else if (tok.startsWith('[')) {
      const m = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(tok);
      if (m && isSafeHttpUrl(m[2])) {
        nodes.push(
          <a
            key={k}
            href={m[2]}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-blue-700 underline underline-offset-2 hover:text-blue-900"
          >
            {m[1]}
          </a>,
        );
      } else {
        nodes.push(m ? m[1] : tok);
      }
    } else if (tok.startsWith('*') && tok.endsWith('*')) {
      nodes.push(
        <em key={k} className="italic text-slate-800">
          {renderInline(tok.slice(1, -1), k)}
        </em>,
      );
    } else {
      nodes.push(tok);
    }
    lastIndex = match.index + tok.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((c) => c.trim());
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('-')) return false;
  return /^\|?[\s:-]+(?:\|[\s:-]+)+\|?$/.test(trimmed);
}

export function MarkdownView({ content, className = '' }: MarkdownViewProps) {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;
  let bIdx = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith('```')) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1;
      blocks.push(
        <pre
          key={`code-${bIdx++}`}
          className="overflow-x-auto rounded-xl border border-slate-200 bg-slate-900 p-3.5 font-mono text-[12px] leading-relaxed text-slate-100 thin-scroll"
        >
          <code>{codeLines.join('\n')}</code>
        </pre>,
      );
      continue;
    }

    // Horizontal rule
    if (/^(?:---|\*\*\*|___)\s*$/.test(trimmed)) {
      blocks.push(<hr key={`hr-${bIdx++}`} className="my-2 border-slate-200" />);
      i += 1;
      continue;
    }

    // Heading (# .. ####)
    const headingMatch = /^(#{1,4})\s+(.*)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = headingMatch[2];
      const key = `h-${bIdx++}`;
      const cls =
        level === 1
          ? 'text-[19px] font-bold tracking-[-0.02em] text-slate-950 pb-1.5 border-b border-slate-200'
          : level === 2
            ? 'mt-3 text-[15px] font-bold tracking-[-0.015em] text-slate-950'
            : level === 3
              ? 'mt-2 text-[13.5px] font-semibold text-slate-900'
              : 'mt-1.5 text-[12.5px] font-semibold uppercase tracking-wide text-slate-700';
      blocks.push(
        level === 1 ? (
          <h1 key={key} className={cls}>{renderInline(text, key)}</h1>
        ) : level === 2 ? (
          <h2 key={key} className={cls}>{renderInline(text, key)}</h2>
        ) : level === 3 ? (
          <h3 key={key} className={cls}>{renderInline(text, key)}</h3>
        ) : (
          <h4 key={key} className={cls}>{renderInline(text, key)}</h4>
        ),
      );
      i += 1;
      continue;
    }

    // GFM pipe table
    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      isTableSeparator(lines[i + 1])
    ) {
      const header = splitTableRow(line);
      const bodyRows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        bodyRows.push(splitTableRow(lines[i]));
        i += 1;
      }
      const key = `tbl-${bIdx++}`;
      blocks.push(
        <div key={key} className="overflow-x-auto rounded-xl border border-slate-200 bg-white thin-scroll">
          <table className="w-full border-collapse text-left text-[12.5px]">
            <thead className="bg-slate-100/90 text-[11.5px] font-semibold text-slate-800">
              <tr>
                {header.map((cell, ci) => (
                  <th key={`${key}-h-${ci}`} className="border-b border-slate-200 px-3 py-2">
                    {renderInline(cell, `${key}-h-${ci}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {bodyRows.map((row, ri) => (
                <tr key={`${key}-r-${ri}`} className="hover:bg-slate-50/80">
                  {header.map((_, ci) => (
                    <td key={`${key}-c-${ri}-${ci}`} className="px-3 py-2 align-top text-slate-700">
                      {renderInline(row[ci] ?? '', `${key}-c-${ri}-${ci}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      const key = `bq-${bIdx++}`;
      blocks.push(
        <blockquote
          key={key}
          className="rounded-r-xl border-l-4 border-amber-400 bg-amber-50/70 px-3.5 py-2.5 text-[13px] leading-relaxed text-amber-950"
        >
          {renderInline(quoteLines.join(' '), key)}
        </blockquote>,
      );
      continue;
    }

    // Unordered list (- or *)
    if (/^[-*]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*]\s+/, ''));
        i += 1;
      }
      const key = `ul-${bIdx++}`;
      blocks.push(
        <ul key={key} className="list-disc space-y-1.5 pl-5 text-[13px] leading-relaxed text-slate-800">
          {items.map((item, li) => (
            <li key={`${key}-${li}`}>{renderInline(item, `${key}-${li}`)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    // Ordered list (1. or 1))
    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+[.)]\s+/, ''));
        i += 1;
      }
      const key = `ol-${bIdx++}`;
      blocks.push(
        <ol key={key} className="list-decimal space-y-1.5 pl-5 text-[13px] leading-relaxed text-slate-800">
          {items.map((item, li) => (
            <li key={`${key}-${li}`}>{renderInline(item, `${key}-${li}`)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    // Paragraph (join contiguous plain lines)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !lines[i].trim().startsWith('#') &&
      !lines[i].trim().startsWith('>') &&
      !lines[i].trim().startsWith('```') &&
      !/^[-*]\s+/.test(lines[i].trim()) &&
      !/^\d+[.)]\s+/.test(lines[i].trim()) &&
      !/^(?:---|\*\*\*|___)\s*$/.test(lines[i].trim()) &&
      !(lines[i].trim().includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    const key = `p-${bIdx++}`;
    blocks.push(
      <p key={key} className="text-[13px] leading-relaxed text-slate-800">
        {renderInline(paraLines.join(' '), key)}
      </p>,
    );
  }

  return <div className={`space-y-3 font-sans ${className}`}>{blocks}</div>;
}
