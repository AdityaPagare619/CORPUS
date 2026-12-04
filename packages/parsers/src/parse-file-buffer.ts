// parseFileBuffer: pure (no fs). bytes -> schema-valid, redacted, 16k NormalizedItem.
import type { NormalizedItem, Source } from '@corpus/contracts';
import { SourceSchema } from '@corpus/contracts';
import { finalize } from './safe.js';
import { registry, type ParserContext } from './registry.js';
import { registerBuiltins } from './register-builtins.js';
import { parseIpynb } from './parsers/ipynb.js';
import { parseSql } from './parsers/sql.js';
import { parsePython, parseShellScript, parseJava, parseR, parseMarkdown, parseJson, parseOther } from './parsers/code.js';
import { parseTerminal, looksLikeTerminal } from './parsers/terminal.js';
import { parseCsv } from './parsers/csv.js';
import { parsePdf } from './parsers/pdf.js';
import { parseImage, parseBinary } from './parsers/binary.js';
import {
  baseName,
  decodeText,
  detectKind,
  extensionOf,
  isProbablyBinary,
  mimeSuggestsText,
  normalizeNewlines,
  stemOf,
  stripBom,
} from './text.js';
import type { ParseFileBufferInput, RawParse } from './types.js';

const TERMINAL_EXTS = new Set(['log']);
const MD_EXTS = new Set(['md', 'markdown']);

function ensureSource(source: Source): Source {
  return SourceSchema.parse(source);
}

export async function parseFileBuffer(input: ParseFileBufferInput): Promise<NormalizedItem> {
  registerBuiltins();

  const source = ensureSource(input.source);
  const filename = input.filename ?? '';
  const ext = extensionOf(filename);
  const title = stemOf(filename) || baseName(filename) || 'Untitled';
  const mimeType = input.mimeType;

  const originPath = input.originPath ?? filename;

  // Binary detection: explicit injected detector wins; else MIME; else heuristic.
  const mimeText = mimeSuggestsText(mimeType);
  const heuristicBinary = isProbablyBinary(input.bytes);
  const binary =
    input.isBinary !== undefined
      ? input.isBinary(input.bytes)
      : mimeText === false
        ? true
        : mimeText === true
          ? false
          : heuristicBinary;

  const kindInfo = detectKind(filename, mimeType, binary);

  const common = {
    source,
    originPath: originPath || undefined,
    ...(input.editDelta ? { editDelta: input.editDelta } : {}),
    ...(input.manualConceptSlug ? { manualConceptSlug: input.manualConceptSlug } : {}),
    title,
  };

  // PDF path (pure; optional injected extractor; never throws).
  if (kindInfo.displayKind === 'pdf') {
    const raw = await parsePdf(input.bytes, title, input.pdfTextExtractor, filename);
    return finalize(raw, common);
  }

  // Image / binary paths (no raw bytes; claimed).
  if (kindInfo.displayKind === 'image') {
    return finalize(parseImage(input.bytes, title), common);
  }
  if (kindInfo.displayKind === 'binary') {
    return finalize(parseBinary(input.bytes, title), common);
  }

  // A known non-text kind shouldn't decode garbage; treat binary `other` safely.
  const rawText = normalizeNewlines(stripBom(decodeText(input.bytes)));

  const ctx: ParserContext = {
    filename,
    title,
    bytes: input.bytes,
    text: rawText,
    ...(mimeType ? { mimeType } : {}),
    ...(input.pdfTextExtractor ? { pdfTextExtractor: input.pdfTextExtractor } : {}),
  };

  // Registry first (built-ins + caller-registered), keyed by extension.
  const registered = registry.get(ext);
  let raw: RawParse;
  if (registered) {
    raw = await registered(ctx);
  } else {
    raw = builtinDispatch(ext, rawText, title, kindInfo.displayKind);
  }

  return finalize(raw, common);
}

function builtinDispatch(ext: string, rawText: string, title: string, displayKind?: string): RawParse {
  if (ext === 'ipynb') return parseIpynb(rawText, title);
  if (ext === 'sql' || ext === 'hql') return parseSql(rawText, title);
  if (ext === 'py') return parsePython(rawText, title);
  if (ext === 'sh' || ext === 'bash' || ext === 'zsh') return parseShellScript(rawText, title);
  if (MD_EXTS.has(ext)) return parseMarkdown(rawText, title);
  if (ext === 'json') return parseJson(rawText, title);
  if (ext === 'csv') return parseCsv(rawText, title);
  if (TERMINAL_EXTS.has(ext)) return parseTerminal(rawText, title);
  // `.txt` / unknown prose-looking files that are actually terminal sessions -> log
  if (!ext || ext === 'txt' || ext === 'text') {
    if (looksLikeTerminal(rawText)) return parseTerminal(rawText, title);
  }
  if (ext === 'java') return parseJava(rawText, title);
  if (ext === 'r') return parseR(rawText, title);
  return parseOther(rawText, title, displayKind);
}
