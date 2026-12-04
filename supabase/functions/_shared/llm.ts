// _shared/llm.ts — provider-agnostic JSON completion over Gemini (server-side).
//
// completeJson(prompt, schema):
//   - Gemini 2.5 Flash (primary) with Gemini 2.5 Flash-Lite fallback.
//   - 8s hard timeout via AbortController per attempt.
//   - response validated with Zod; code fences (```json ... ```) stripped.
//   - SILENT FALLBACK: any timeout / HTTP error / parse / schema error / missing
//     key returns `null`. We NEVER surface a raw LLM error to callers, and we
//     NEVER emit random output — callers use deterministic fallbacks on null.
//   - API key read from env and NEVER printed, logged, or returned.
import { z } from 'zod';

const DEFAULT_TIMEOUT_MS = 8_000;
const PRIMARY_MODEL = 'gemini-2.5-flash';
const FALLBACK_MODEL = 'gemini-2.5-flash-lite';
const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta';

type EnvLike = { env?: { get?: (k: string) => string | undefined } };
type ProcessLike = { env?: Record<string, string | undefined> };

function envGet(key: string): string | undefined {
  const deno = (globalThis as { Deno?: EnvLike }).Deno;
  const v1 = deno?.env?.get?.(key);
  if (v1) return v1;
  const proc = (globalThis as { process?: ProcessLike }).process;
  const v2 = proc?.env?.[key];
  return v2 || undefined;
}

/** Gemini API key (never printed). */
function geminiApiKey(): string | undefined {
  return envGet('GEMINI_API_KEY') ?? envGet('GOOGLE_GENERATIVE_AI_API_KEY') ?? envGet('GOOGLE_API_KEY');
}

export interface CompleteJsonOptions {
  /** Override model. */
  model?: string;
  /** Per-attempt timeout; default 8000ms. */
  timeoutMs?: number;
  /** System instruction prepended to the user prompt. */
  systemInstruction?: string;
  /** Sampling temperature; default 0 (deterministic-leaning). */
  temperature?: number;
}

/** Strip ```json fences / ``` fences and surrounding whitespace. */
export function stripCodeFences(text: string): string {
  let t = text.trim();
  // ```json\n...\n```  or  ```\n...\n```
  const fence = /^```(?:json|JSON)?\s*\n?([\s\S]*?)\n?```$/;
  const m = fence.exec(t);
  if (m && m[1] !== undefined) t = m[1].trim();
  return t;
}

/** Extract the first balanced JSON object/array substring, if any. */
function extractJsonCandidate(text: string): string {
  const t = stripCodeFences(text);
  // fast path
  if ((t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']'))) return t;
  const firstObj = t.indexOf('{');
  const firstArr = t.indexOf('[');
  let start = -1;
  if (firstObj >= 0 && firstArr >= 0) start = Math.min(firstObj, firstArr);
  else start = Math.max(firstObj, firstArr);
  if (start < 0) return t;
  const open = t[start] === '[' ? '[' : '{';
  const close = open === '[' ? ']' : '}';
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < t.length; i++) {
    const ch = t[i]!;
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === open) depth++;
    else if (ch === close) { depth--; if (depth === 0) return t.slice(start, i + 1); }
  }
  return t.slice(start);
}

async function geminiOnce(
  model: string,
  prompt: string,
  opts: CompleteJsonOptions,
  timeoutMs: number,
): Promise<string | null> {
  const key = geminiApiKey();
  if (!key) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const url = `${GEMINI_API_BASE}/models/${encodeURIComponent(model)}:generateContent`;
    const body = {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      ...(opts.systemInstruction
        ? { systemInstruction: { parts: [{ text: opts.systemInstruction }] } }
        : {}),
      generationConfig: {
        responseMimeType: 'application/json',
        temperature: opts.temperature ?? 0,
      },
    };
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) return null; // silent
    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
    return text || null;
  } catch {
    return null; // timeout / abort / network -> silent
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Complete a prompt and validate the JSON response against `schema`.
 * Returns parsed `T`, or `null` on ANY failure (silent fallback). Never throws.
 */
export async function completeJson<T>(
  prompt: string,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  opts: CompleteJsonOptions = {},
): Promise<T | null> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const models = [opts.model ?? envGet('GEMINI_MODEL') ?? PRIMARY_MODEL, FALLBACK_MODEL];
  const seen = new Set<string>();

  for (const model of models) {
    if (seen.has(model)) continue;
    seen.add(model);
    const raw = await geminiOnce(model, prompt, opts, timeoutMs);
    if (raw === null) continue;
    try {
      const candidate = extractJsonCandidate(raw);
      const parsed = schema.safeParse(JSON.parse(candidate));
      if (parsed.success) return parsed.data;
    } catch {
      /* malformed JSON -> try next model, then silent null */
    }
  }
  return null;
}

/** True when a Gemini key is present (does NOT print it). */
export function llmConfigured(): boolean {
  return geminiApiKey() !== undefined;
}

export { z };
