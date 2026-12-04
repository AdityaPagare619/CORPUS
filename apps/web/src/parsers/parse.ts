// parse.ts - client-side, no-WASM parsers producing contracts NormalizedItem
// pieces. Secrets are redacted by the engine BEFORE ingest (reuse engine
// `redact`). Pure functions; safe inside a Web Worker. No OCR. No WASM.
import type { ArtifactKind, Evidence, Source } from '@corpus/contracts';
import { redact } from '@corpus/engine';

export const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

const EXT_KIND: Record<string, ArtifactKind> = {
  ipynb: 'ipynb',
  py: 'py',
  sql: 'sql',
  hql: 'sql',
  sh: 'sh',
  bash: 'sh',
  md: 'md',
  markdown: 'md',
  log: 'log',
  txt: 'log',
  csv: 'csv',
  json: 'json',
};

export function kindForName(name: string): ArtifactKind {
  const ext = (name.split('.').pop() ?? '').toLowerCase();
  return EXT_KIND[ext] ?? 'other';
}

export interface ParsedFile {
  kind: ArtifactKind;
  title: string;
  text: string;
  evidence: Evidence;
  meta: Record<string, unknown>;
  originPath: string;
  source: Source;
  redactionsCount: number;
}

export interface NotebookParse {
  text: string;
  executedCells: number;
  outputBlocks: number;
  cellCount: number;
  parseWarning?: string;
}

export function parseNotebook(text: string): NotebookParse {
  try {
    const nb = JSON.parse(text) as { cells?: Array<{ cell_type?: string; source?: unknown; outputs?: unknown[] }> };
    const cells = Array.isArray(nb.cells) ? nb.cells : [];
    let code = '';
    let markdown = '';
    let outputs = 0;
    let executed = 0;
    for (const cell of cells) {
      const source = Array.isArray(cell.source) ? cell.source.join('') : String(cell.source ?? '');
      if (cell.cell_type === 'code') {
        code += `${source}\n`;
        if (Array.isArray(cell.outputs) && cell.outputs.length) {
          executed++;
          for (const output of cell.outputs as Array<Record<string, unknown>>) {
            const plain = (output['text'] ?? (output['data'] as Record<string, unknown> | undefined)?.['text/plain']) as unknown;
            if (plain) {
              code += `\n# OUTPUT\n${Array.isArray(plain) ? plain.join('') : String(plain)}\n`;
              outputs++;
            }
          }
        }
      } else {
        markdown += `${source}\n`;
      }
    }
    return { text: `${markdown}\n${code}`.trim(), executedCells: executed, outputBlocks: outputs, cellCount: cells.length };
  } catch {
    return { text: text, executedCells: 0, outputBlocks: 0, cellCount: 0, parseWarning: 'Notebook JSON could not be parsed; raw text retained.' };
  }
}

const EXIT_ZERO = /(?:exit(?: code)?\s*[:=]?\s*0|\$\s*echo\s+\$\?\s*\n0)/i;

export interface ParseInput {
  name: string;
  mime?: string;
  bytes: number;
  text?: string; // pre-decoded text for non-binary
  binaryNote?: string; // for binary kinds we keep metadata only
}

export function parseTextFile(input: ParseInput, source: Source = 'upload'): ParsedFile {
  const kind = kindForName(input.name);
  const rawText = input.text ?? '';
  let text = rawText;
  let evidence: Evidence = 'none';
  const meta: Record<string, unknown> = { bytes: input.bytes, mime: input.mime ?? 'unknown' };

  if (kind === 'ipynb') {
    const nb = parseNotebook(rawText);
    text = nb.text;
    meta['executedCells'] = nb.executedCells;
    meta['outputBlocks'] = nb.outputBlocks;
    meta['cellCount'] = nb.cellCount;
    if (nb.parseWarning) meta['parseWarning'] = nb.parseWarning;
    evidence = nb.executedCells > 0 ? 'proof' : 'none';
  } else if (kind === 'log') {
    evidence = EXIT_ZERO.test(rawText) ? 'proof' : 'none';
    meta['lineCount'] = rawText.split(/\r?\n/).length;
  } else if (kind === 'csv') {
    meta['lineCount'] = rawText.split(/\r?\n/).length;
  }

  const { text: redactedText, redactionsCount } = redact(text);
  return {
    kind,
    title: input.name,
    text: redactedText,
    evidence,
    meta: { ...meta, redactionsCount },
    originPath: input.name,
    source,
    redactionsCount,
  };
}

export function parseBinaryMetadata(input: { name: string; mime?: string; bytes: number }, source: Source = 'upload'): ParsedFile {
  return {
    kind: kindForName(input.name),
    title: input.name,
    text: `${input.name} · ${input.bytes} bytes · binary metadata retained`,
    evidence: 'claimed',
    meta: { bytes: input.bytes, mime: input.mime ?? 'unknown' },
    originPath: input.name,
    source,
    redactionsCount: 0,
  };
}

export function isBinaryKind(name: string): boolean {
  const kind = kindForName(name);
  if (kind === 'other') {
    const ext = (name.split('.').pop() ?? '').toLowerCase();
    return ['pdf', 'png', 'jpg', 'jpeg', 'webp', 'xlsx', 'pbix', 'twbx', 'java'].includes(ext);
  }
  return false;
}
