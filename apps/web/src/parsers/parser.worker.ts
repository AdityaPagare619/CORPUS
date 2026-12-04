// parser.worker.ts - Web Worker for client-side parsing (no WASM, no OCR).
// Uses the REAL @corpus/parsers package. Secrets are redacted before transport.
// PDF text extraction is handled separately by pdf.worker with lazy pdfjs.
import { parseFileBuffer } from '@corpus/parsers';
import type { Source } from '@corpus/contracts';
import { MAX_FILE_BYTES, type ParsedFile } from './parse';
import { toParsedFile } from './toParsedFile';

interface ParseRequest {
  id: string;
  name: string;
  mime?: string;
  bytes: number;
  buffer?: ArrayBuffer;
  source?: Source;
}

const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<ParseRequest>) => void) | null;
  postMessage: (msg: unknown) => void;
};

ctx.onmessage = async (e: MessageEvent<ParseRequest>) => {
  const req = e.data;
  try {
    if (req.bytes > MAX_FILE_BYTES) {
      ctx.postMessage({ id: req.id, ok: false, error: `File is over 10 MB: ${req.name}` });
      return;
    }
    const bytes = req.buffer ? new Uint8Array(req.buffer) : new Uint8Array();
    const source: Source = req.source ?? 'upload';
    const item = await parseFileBuffer({
      filename: req.name,
      originPath: req.name,
      bytes,
      mimeType: req.mime,
      source,
    });
    const parsed: ParsedFile = toParsedFile(item, source);
    ctx.postMessage({ id: req.id, ok: true, parsed });
  } catch (err) {
    ctx.postMessage({ id: req.id, ok: false, error: err instanceof Error ? err.message : 'parse error' });
  }
};
