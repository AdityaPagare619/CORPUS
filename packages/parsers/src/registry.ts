// Parser registry: extension -> parser. Built-ins registered; callers may add more.
import type { PdfTextExtractor, RawParse } from './types.js';

export interface ParserContext {
  filename: string;
  title: string;
  /** raw bytes */
  bytes: Uint8Array;
  /** decoded UTF-8 ('' for binary) */
  text: string;
  mimeType?: string;
  pdfTextExtractor?: PdfTextExtractor;
}

export type ParserFn = (ctx: ParserContext) => RawParse | Promise<RawParse>;

function normKey(ext: string): string {
  return ext.replace(/^\./, '').toLowerCase();
}

export class ParserRegistry {
  private readonly map = new Map<string, ParserFn>();

  register(extensions: string | string[], parser: ParserFn): this {
    const exts = Array.isArray(extensions) ? extensions : [extensions];
    for (const e of exts) this.map.set(normKey(e), parser);
    return this;
  }

  unregister(extension: string): this {
    this.map.delete(normKey(extension));
    return this;
  }

  has(extension: string): boolean {
    return this.map.has(normKey(extension));
  }

  get(extension: string): ParserFn | undefined {
    return this.map.get(normKey(extension));
  }

  keys(): string[] {
    return [...this.map.keys()];
  }
}

/** Shared default registry. */
export const registry = new ParserRegistry();

export function registerParser(extensions: string | string[], parser: ParserFn): void {
  registry.register(extensions, parser);
}

export function getParser(extension: string): ParserFn | undefined {
  return registry.get(extension);
}
