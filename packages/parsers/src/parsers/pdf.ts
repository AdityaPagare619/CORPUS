// PDF parser. kind='other' + meta.displayKind='pdf'. Optional injected extractor.
// first-30 pages + 16k cap; NO OCR in core; metadata-only fallback when no text.
// Reading slides is passive -> evidence 'none' (Ghost, R1). Encrypted/scanned PDFs never throw.
import { PDF_MAX_PAGES, type PdfTextExtractor, type RawParse } from '../types.js';

function clipPages(text: string): { text: string; pages: number } {
  // If an extractor emits form-feed page breaks, keep at most PDF_MAX_PAGES pages.
  const pages = text.split('\f');
  const kept = pages.slice(0, PDF_MAX_PAGES);
  return { text: kept.join('\n'), pages: kept.length };
}

export async function parsePdf(
  bytes: Uint8Array,
  title: string,
  pdfTextExtractor?: PdfTextExtractor,
  filename = title,
): Promise<RawParse> {
  let extracted: string | null | undefined;
  if (pdfTextExtractor) {
    try {
      extracted = await pdfTextExtractor(bytes, filename);
    } catch {
      extracted = undefined; // extractor failure (encrypted/corrupt) -> metadata-only fallback
    }
  }

  const clipped = typeof extracted === 'string' ? clipPages(extracted) : { text: '', pages: 0 };
  const text = clipped.text.trim();

  const body =
    text.length > 0
      ? `PDF: ${title}\n\n${text}`
      : `PDF: ${title}\n\n[no extractable text; metadata-only trace; no OCR]`;

  return {
    kind: 'other',
    displayKind: 'pdf',
    title,
    text: body,
    evidence: 'none',
    meta: {
      pdf: true,
      byteLength: bytes.length,
      extractedText: text.length > 0,
      pagesScanned: text.length > 0 ? clipped.pages : 0,
      noOcr: true,
      ...(text.length === 0 ? { metadataOnlyFallback: true } : {}),
    },
  };
}
