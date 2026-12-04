// workerClient.ts - spawn parsing Web Workers lazily; main thread stays free.
// PDF worker is created only on first PDF. No WASM. Never hangs on worker error.
import { MAX_FILE_BYTES, type ParsedFile } from './parse';

let parserWorker: Worker | null = null;
let pdfWorker: Worker | null = null;
let seq = 0;

function getParserWorker(): Worker {
  if (!parserWorker) {
    parserWorker = new Worker(new URL('./parser.worker.ts', import.meta.url), { type: 'module' });
  }
  return parserWorker;
}

function getPdfWorker(): Worker {
  if (!pdfWorker) {
    pdfWorker = new Worker(new URL('./pdf.worker.ts', import.meta.url), { type: 'module' });
  }
  return pdfWorker;
}

function isPdf(name: string, mime?: string): boolean {
  return name.toLowerCase().endsWith('.pdf') || mime === 'application/pdf';
}

export interface ParseFileResult {
  ok: boolean;
  parsed?: ParsedFile;
  error?: string;
}

export async function parseFileInWorker(file: File, source: ParsedFile['source'] = 'upload'): Promise<ParseFileResult> {
  // Guard before transferring bytes; the workers re-check as defence in depth.
  if (file.size > MAX_FILE_BYTES) {
    return { ok: false, error: `File is over 10 MB: ${file.name}` };
  }
  const id = `p${++seq}`;
  let buffer: ArrayBuffer;
  try {
    buffer = await file.arrayBuffer();
  } catch {
    return { ok: false, error: `Could not read ${file.name}` };
  }
  const pdf = isPdf(file.name, file.type);
  let worker: Worker;
  try {
    worker = pdf ? getPdfWorker() : getParserWorker();
  } catch {
    return { ok: false, error: 'Parsing worker unavailable in this browser' };
  }

  return new Promise<ParseFileResult>((resolve) => {
    let settled = false;
    const finish = (result: ParseFileResult): void => {
      if (settled) return;
      settled = true;
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
      resolve(result);
    };
    const onMessage = (e: MessageEvent): void => {
      const msg = e.data as { id: string; ok: boolean; parsed?: ParsedFile; error?: string };
      if (msg.id !== id) return;
      finish({ ok: msg.ok, parsed: msg.parsed, error: msg.error });
    };
    const onError = (e: ErrorEvent): void => {
      finish({ ok: false, error: e.message || 'Parsing worker crashed' });
    };
    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);
    if (pdf) {
      worker.postMessage({ id, name: file.name, buffer }, [buffer]);
    } else {
      worker.postMessage({ id, name: file.name, mime: file.type, bytes: file.size, buffer, source }, [buffer]);
    }
  });
}
