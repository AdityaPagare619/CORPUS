// @corpus/parsers - pure, zero-I/O. Only runtime deps: zod + @corpus/contracts + @corpus/engine.
// No node:* builtins, no fs, no Buffer in the core. Output is always NormalizedItemSchema-valid.

export const PARSERS_VERSION = '0.1.0' as const;

export { parseFileBuffer } from './parse-file-buffer.js';
export { parseUrlClip } from './parse-url-clip.js';
export { classifyUrl } from './url.js';
export type { UrlClass, UrlInfo } from './url.js';

export {
  registry,
  ParserRegistry,
  registerParser,
  getParser,
} from './registry.js';
export type { ParserFn, ParserContext } from './registry.js';
export { registerBuiltins } from './register-builtins.js';

export { finalize } from './safe.js';
export { extensionOf, baseName, stemOf, decodeText, isProbablyBinary } from './text.js';
export { MAX_TEXT_CHARS, IPYNB_OUTPUT_CAP, PDF_MAX_PAGES, CSV_INFER_ROWS, CSV_FIRST20 } from './types.js';
export type {
  ParseFileBufferInput,
  ParseUrlClipInput,
  PdfTextExtractor,
  BinaryDetector,
  RawParse,
  ParseCommon,
} from './types.js';

// individual parsers (also usable directly; all outputs flow through `finalize`)
export { parseIpynb } from './parsers/ipynb.js';
export { parseSql } from './parsers/sql.js';
export {
  parsePython,
  parseShellScript,
  parseJava,
  parseR,
  parseMarkdown,
  parseJson,
  parseOther,
} from './parsers/code.js';
export { parseTerminal } from './parsers/terminal.js';
export { parseCsv, parseCsvRows } from './parsers/csv.js';
export { parsePdf } from './parsers/pdf.js';
export { parseImage, parseBinary } from './parsers/binary.js';

// re-export the contract surface callers need
export { NormalizedItemSchema, SourceSchema, ArtifactKindSchema, EditDeltaSchema } from '@corpus/contracts';
export type { NormalizedItem, NormalizedItemMeta, Source, ArtifactKind, EditDelta, Evidence } from '@corpus/contracts';
