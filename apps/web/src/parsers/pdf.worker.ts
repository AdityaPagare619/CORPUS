// pdf.worker.ts - LAZY pdfjs Web Worker. pdfjs-dist is dynamically imported
// only when a PDF is actually parsed. No OCR. No WASM execution.
// Parsing still goes through @corpus/parsers for redaction + schema-safe output.
import { parseFileBuffer } from '@corpus/parsers';
import type { ParsedFile } from './parse';
import { toParsedFile } from './toParsedFile';
import pdfjsWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

interface PdfRequest {
  id: string;
  name: string;
  buffer: ArrayBuffer;
}

const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<PdfRequest>) => void) | null;
  postMessage: (msg: unknown) => void;
};

const PDF_MAX_PAGES = 30;

ctx.onmessage = async (e: MessageEvent<PdfRequest>) => {
  const req = e.data;
  try {
    // Lazy import: pdfjs chunk is only fetched on first PDF.
    const pdfjs = await import('pdfjs-dist');
    // Point pdfjs at its own bundled worker; we are already off the main thread.
    // No WASM execution; image decoding is not performed (text extraction only).
    try { pdfjs.GlobalWorkerOptions.workerSrc = pdfjsWorkerUrl; } catch { /* leave default */ }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const loadingTask = pdfjs.getDocument({ data: new Uint8Array(req.buffer), isEvalSupported: false, disableFontFace: true } as any);
    const doc = await loadingTask.promise;
    let text = '';
    const pages = Math.min(doc.numPages, PDF_MAX_PAGES);
    // Keep memory bounded: parseFileBuffer only keeps 16k chars anyway.
    const TEXT_BUDGET = 64_000;
    for (let p = 1; p <= pages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const strings = content.items.map((it) => ('str' in it ? it.str : '')).join(' ');
      text += `${strings}\n`;
      if (text.length >= TEXT_BUDGET) break;
    }

    const item = await parseFileBuffer({
      filename: req.name,
      originPath: req.name,
      bytes: new Uint8Array(req.buffer),
      source: 'upload',
      pdfTextExtractor: async () => text,
    });
    const parsed: ParsedFile = toParsedFile(item, 'upload');
    ctx.postMessage({ id: req.id, ok: true, parsed });
  } catch (err) {
    ctx.postMessage({ id: req.id, ok: false, error: err instanceof Error ? err.message : 'PDF parse error' });
  }
};
