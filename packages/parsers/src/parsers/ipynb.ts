// Jupyter notebook parser. Safe against malformed JSON; outputs capped; no raw dumps.
import type { Evidence } from '@corpus/contracts';
import { normalizeErrorSig } from '@corpus/engine';
import { IPYNB_OUTPUT_CAP, MAX_TEXT_CHARS, type RawParse } from '../types.js';
import { normalizeNewlines } from '../text.js';

/**
 * Inline base64 payloads (`data:image/png;base64,...` in markdown/HTML, or a
 * bare 200+ char base64 run) are replaced before text is built, so a giant
 * embedded plot never bloats the payload, the 16k budget, or the content hash.
 */
const DATA_URI_RE = /data:[a-z0-9.+/-]+;base64,[A-Za-z0-9+/=\s]{64,}/gi;
const BARE_BASE64_RE = /[A-Za-z0-9+/]{200,}={0,2}/g;
export function stripBase64Blobs(s: string): string {
  return s.replace(DATA_URI_RE, '[base64 blob stripped]').replace(BARE_BASE64_RE, '[base64 blob stripped]');
}

interface NbCell {
  cell_type?: unknown;
  source?: unknown;
  outputs?: unknown;
  execution_count?: unknown;
  metadata?: unknown;
}
interface NbOutput {
  output_type?: unknown;
  text?: unknown;
  ename?: unknown;
  evalue?: unknown;
  data?: unknown;
  traceback?: unknown;
}

function srcToString(src: unknown): string {
  if (typeof src === 'string') return src;
  if (Array.isArray(src)) return src.map((x) => (typeof x === 'string' ? x : '')).join('');
  return '';
}

function asText(v: unknown): string {
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'string' ? x : '')).join('');
  return '';
}

// Python import extraction (shared shape with code parser, kept local to avoid cycles).
const PY_IMPORT_RE = /^\s*(?:import\s+([A-Za-z0-9_.]+)|from\s+([A-Za-z0-9_.]+)\s+import\s+)/gm;
function pyImports(code: string): string[] {
  const out = new Set<string>();
  PY_IMPORT_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = PY_IMPORT_RE.exec(code)) !== null) {
    const name = (m[1] ?? m[2] ?? '').trim();
    if (name) out.add(name);
  }
  return [...out];
}

function outputText(out: NbOutput): string {
  if (!out || typeof out !== 'object') return '';
  const type = typeof out.output_type === 'string' ? out.output_type : '';
  if (type === 'error') return '';
  const parts: string[] = [];
  parts.push(asText(out.text));
  const data = out.data;
  if (data && typeof data === 'object') {
    const d = data as Record<string, unknown>;
    parts.push(asText(d['text/plain']));
    // stream-style
    parts.push(asText((d as Record<string, unknown>)['text']));
  }
  return parts.filter(Boolean).join('\n');
}

export interface FinalError {
  ename: string;
  evalue: string;
}

export interface IpynbResult extends RawParse {
  meta: NonNullable<RawParse['meta']>;
}

export function parseIpynb(rawText: string, title: string): RawParse {
  let nb: unknown;
  try {
    nb = JSON.parse(rawText);
  } catch {
    nb = undefined;
  }

  const cells: NbCell[] =
    nb && typeof nb === 'object' && Array.isArray((nb as { cells?: unknown }).cells)
      ? ((nb as { cells: unknown[] }).cells.filter((c) => c && typeof c === 'object') as NbCell[])
      : [];

  const headings: string[] = [];
  const codeChunks: string[] = [];
  const outputs: string[] = [];
  const imports = new Set<string>();
  let executedCells = 0;
  let finalError: FinalError | undefined;

  for (const cell of cells) {
    const type = typeof cell.cell_type === 'string' ? cell.cell_type : '';
    const source = srcToString(cell.source);
    if (type === 'markdown') {
      for (const line of source.split('\n')) {
        const h = /^\s{0,3}(#{1,6})\s+(.*\S)\s*$/.exec(line);
        if (h) headings.push(h[2]!.trim());
      }
    } else if (type === 'code') {
      if (source.trim()) codeChunks.push(source);
      for (const imp of pyImports(source)) imports.add(imp);

      const execCount = cell.execution_count;
      const cellOutputs = Array.isArray(cell.outputs) ? (cell.outputs as NbOutput[]) : [];
      const hasExecCount = typeof execCount === 'number' && Number.isFinite(execCount);
      if (hasExecCount || cellOutputs.length > 0) executedCells++;

      for (const out of cellOutputs) {
        if (!out || typeof out !== 'object') continue;
        const otype = typeof out.output_type === 'string' ? out.output_type : '';
        if (otype === 'error') {
          finalError = {
            ename: typeof out.ename === 'string' ? out.ename : 'Error',
            evalue: typeof out.evalue === 'string' ? out.evalue : '',
          };
        }
        const t = outputText(out);
        if (t) outputs.push(t);
      }
    }
  }

  // Cap outputs so notebooks can't blow the 16k budget.
  let outputBlock = outputs.join('\n').trim();
  if (outputBlock.length > IPYNB_OUTPUT_CAP) outputBlock = outputBlock.slice(0, IPYNB_OUTPUT_CAP);

  outputBlock = stripBase64Blobs(outputBlock);

  const headingBlock = headings.length ? '# Headings\n' + headings.map((h) => `- ${h}`).join('\n') : '';
  const errorBlock = finalError ? `# Final error\n${finalError.ename}: ${finalError.evalue}` : '';
  const outBlock = outputBlock ? '# Outputs\n' + outputBlock : '';
  let codeBlock = codeChunks.length ? '# Code\n' + stripBase64Blobs(codeChunks.join('\n\n')) : '';
  // Budget: shrink code first so outputs + final error survive the 16k cap.
  const fixed = [headingBlock, outBlock, errorBlock].filter(Boolean).join('\n\n').length + 8;
  if (codeBlock && codeBlock.length + fixed > MAX_TEXT_CHARS) {
    codeBlock = codeBlock.slice(0, Math.max(0, MAX_TEXT_CHARS - fixed));
  }
  const sections = [headingBlock, codeBlock, outBlock, errorBlock].filter(Boolean);

  const text = normalizeNewlines(stripBase64Blobs(sections.join('\n\n')));
  const evidence: Evidence = executedCells > 0 ? 'proof' : 'claimed';

  const meta: NonNullable<RawParse['meta']> = {
    executedCells,
    headings,
    ...(finalError
      ? {
          finalError,
          ename: finalError.ename,
          evalue: finalError.evalue,
          errorSignature: normalizeErrorSig(`${finalError.ename}: ${finalError.evalue}`),
        }
      : {}),
  };

  return {
    kind: 'ipynb',
    title,
    text,
    evidence,
    meta,
    ...(imports.size ? { imports: [...imports] } : {}),
  };
}
