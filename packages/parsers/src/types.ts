// Shared types for @corpus/parsers. No Node built-ins; pure data in/out.
import type {
  ArtifactKind,
  EditDelta,
  EventTrace,
  Evidence,
  NormalizedItem,
  NormalizedItemMeta,
  Source,
} from '@corpus/contracts';

/** Hard cap on emitted normalized text (requirement: redact + 16k). */
export const MAX_TEXT_CHARS = 16000;
/** ipynb outputs are capped so a huge cell cannot blow the 16k budget. */
export const IPYNB_OUTPUT_CAP = 4000;
/** pdf: at most this many pages are considered. */
export const PDF_MAX_PAGES = 30;
/** csv: inferred dtypes scan at most this many data rows. */
export const CSV_INFER_ROWS = 20;
/** csv: `first20` alias for the dtype-inference window. */
export const CSV_FIRST20 = CSV_INFER_ROWS;

/**
 * Injected PDF text extractor. Core stays pure: callers (CLI / edge) pass a
 * real extractor; parsers never touch fs. Return `null`/`undefined`/'' when
 * no text can be extracted -> metadata-only fallback (no OCR in core).
 */
export type PdfTextExtractor = (
  bytes: Uint8Array,
  filename: string,
) => string | null | undefined | Promise<string | null | undefined>;

/** Optional injected binary detector; default is a NUL/control-byte heuristic. */
export type BinaryDetector = (bytes: Uint8Array) => boolean;

/** Input to {@link parseFileBuffer}. `bytes` is raw file content (never decoded by caller). */
export interface ParseFileBufferInput {
  /** File name incl. extension; used for kind detection, title, lineage. */
  filename: string;
  /** Origin path on disk (any platform); normalized downstream. */
  originPath?: string;
  /** Raw bytes. Text files are UTF-8 decoded internally. */
  bytes: Uint8Array;
  /** Optional MIME type; extension wins for kind, MIME breaks ties. */
  mimeType?: string;
  /** Capture surface; must be a valid `Source` (never `system`). */
  source: Source;
  /** Save telemetry (paste-burst); attached as `meta.editDelta`. */
  editDelta?: EditDelta;
  /** Concept override -> `manualConceptSlug`. */
  manualConceptSlug?: string;
  /** Injected PDF text extractor (pdf kind only). */
  pdfTextExtractor?: PdfTextExtractor;
  /** Optional injected binary detector. */
  isBinary?: BinaryDetector;
}

/** Input to {@link parseUrlClip}. */
export interface ParseUrlClipInput {
  /** Target URL; malformed URLs yield a safe item, never throw. */
  url: string;
  /** Clipped visible text (if the host already extracted it). */
  text?: string;
  /** Page title; derived from URL when absent. */
  title?: string;
  /** Capture timestamp (ISO-8601) -> `meta.capturedAt`. */
  capturedAt?: string;
  /** Watch minutes for video/lecture traces -> `meta.watchMinutes`. */
  watchMinutes?: number;
  /** Capture surface; default `clip`. */
  source?: Source;
  /** Origin path; defaults to the URL. */
  originPath?: string;
  /** Save telemetry. */
  editDelta?: EditDelta;
  /** Concept override. */
  manualConceptSlug?: string;
}

/** Unvalidated parser output before redaction/capping/schema-validation. */
export interface RawParse {
  kind: ArtifactKind;
  title?: string;
  text: string;
  evidence: Evidence;
  meta?: NormalizedItemMeta;
  events?: EventTrace[];
  /** Goes to `meta.displayKind` (kind stays a valid ArtifactKind). */
  displayKind?: string;
  /** `meta.imports` (linker weight 2). */
  imports?: string[];
}

/** Context shared by every parser. */
export interface ParseCommon {
  source: Source;
  originPath?: string;
  editDelta?: EditDelta;
  manualConceptSlug?: string;
  /** Fallback title (e.g. filename). */
  title?: string;
  /** lineageKey; derived from kind+originPath/title when absent. */
  lineageKey?: string;
}

export type { NormalizedItem };
