// Source-code parser: py / sh / java / R / md / json / other.
// kind mapping per ArtifactKindSchema; extra kinds -> other + meta.displayKind. No invented kinds.
import type { ArtifactKind } from '@corpus/contracts';
import type { RawParse } from '../types.js';

const PY_IMPORT_RE = /^\s*(?:import\s+([A-Za-z0-9_.]+)|from\s+([A-Za-z0-9_.]+)\s+import\s+)/gm;
const PY_DEF_RE = /^\s*def\s+([A-Za-z_][A-Za-z0-9_]*)/gm;
const PY_CLASS_RE = /^\s*class\s+([A-Za-z_][A-Za-z0-9_]*)/gm;

function collect(re: RegExp, text: string, group = 1): string[] {
  const out: string[] = [];
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const v = (m[group] ?? '').trim();
    if (v) out.push(v);
  }
  return [...new Set(out)];
}

function pyImports(text: string): string[] {
  const out = new Set<string>();
  PY_IMPORT_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = PY_IMPORT_RE.exec(text)) !== null) {
    const name = (m[1] ?? m[2] ?? '').trim();
    if (name) out.add(name);
  }
  return [...out];
}

// --- Python ---
export function parsePython(text: string, title: string): RawParse {
  return {
    kind: 'py',
    title,
    text,
    evidence: 'claimed',
    meta: { functions: collect(PY_DEF_RE, text), classes: collect(PY_CLASS_RE, text) },
    imports: pyImports(text),
  };
}

// --- Shell script ---
const SH_CMD_RE = /^\s*(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)*([A-Za-z0-9_./-]+)/gm;
export function parseShellScript(text: string, title: string): RawParse {
  const commands = new Set<string>();
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    SH_CMD_RE.lastIndex = 0;
    const m = SH_CMD_RE.exec(line);
    if (m && m[1]) commands.add(m[1]);
  }
  return { kind: 'sh', title, text, evidence: 'claimed', meta: { commands: [...commands] } };
}

// --- Java ---
const JAVA_IMPORT_RE = /^\s*import\s+(?:static\s+)?([A-Za-z0-9_.]+);/gm;
const JAVA_CLASS_RE = /\b(?:class|interface|enum|record)\s+([A-Za-z_][A-Za-z0-9_]*)/g;
const JAVA_METHOD_RE =
  /(?:public|private|protected|static|final|abstract|synchronized|\s)+[A-Za-z0-9_<>\[\].]+\s+([A-Za-z_][A-Za-z0-9_]*)\s*\([^;{}]*\)\s*(?:throws\s+[A-Za-z0-9_.,\s]+)?\{/g;

export function parseJava(text: string, title: string): RawParse {
  return {
    kind: 'other',
    displayKind: 'java',
    title,
    text,
    evidence: 'claimed',
    meta: { classes: collect(JAVA_CLASS_RE, text), functions: collect(JAVA_METHOD_RE, text) },
    imports: collect(JAVA_IMPORT_RE, text),
  };
}

// --- R ---
const R_IMPORT_RE = /\b(?:library|require|requireNamespace)\s*\(\s*["']?([A-Za-z0-9_.]+)["']?\s*\)/g;
const R_FN_RE = /\b([A-Za-z.][A-Za-z0-9._]*)\s*(?:<-|=)\s*function\s*\(/g;
export function parseR(text: string, title: string): RawParse {
  return {
    kind: 'other',
    title,
    text,
    evidence: 'claimed',
    meta: { functions: collect(R_FN_RE, text) },
    imports: collect(R_IMPORT_RE, text),
  };
}

// --- Markdown ---
export function parseMarkdown(text: string, title: string): RawParse {
  const headings: string[] = [];
  for (const line of text.split('\n')) {
    const h = /^\s{0,3}(#{1,6})\s+(.*\S)\s*$/.exec(line);
    if (h) headings.push(h[2]!.trim());
  }
  return { kind: 'md', title, text, evidence: 'claimed', meta: { headings } };
}

// --- JSON ---
export function parseJson(rawText: string, title: string): RawParse {
  let valid = true;
  let value: unknown;
  try {
    value = JSON.parse(rawText);
  } catch {
    valid = false;
    value = undefined;
  }
  const topLevelType = valid ? Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value : 'unknown';
  return {
    kind: 'json' as ArtifactKind,
    title,
    text: rawText,
    evidence: 'claimed',
    meta: { jsonValid: valid, topLevelType },
  };
}

// --- generic other ---
export function parseOther(text: string, title: string, displayKind?: string): RawParse {
  return { kind: 'other', ...(displayKind ? { displayKind } : {}), title, text, evidence: 'claimed' };
}
