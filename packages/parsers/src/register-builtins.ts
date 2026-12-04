// Register built-in parsers on the shared registry.
import { registry, type ParserContext } from './registry.js';
import { parseIpynb } from './parsers/ipynb.js';
import { parseSql } from './parsers/sql.js';
import { parsePython, parseShellScript, parseJava, parseR, parseMarkdown, parseJson, parseOther } from './parsers/code.js';
import { parseTerminal } from './parsers/terminal.js';
import { parseCsv } from './parsers/csv.js';
import { parsePdf } from './parsers/pdf.js';
import { parseImage, parseBinary } from './parsers/binary.js';

let registered = false;

export function registerBuiltins(): void {
  if (registered) return;
  registered = true;

  registry.register('ipynb', (c: ParserContext) => parseIpynb(c.text, c.title));
  registry.register(['sql', 'hql'], (c: ParserContext) => parseSql(c.text, c.title));
  registry.register('py', (c: ParserContext) => parsePython(c.text, c.title));
  registry.register(['sh', 'bash', 'zsh'], (c: ParserContext) => parseShellScript(c.text, c.title));
  registry.register(['md', 'markdown'], (c: ParserContext) => parseMarkdown(c.text, c.title));
  registry.register('json', (c: ParserContext) => parseJson(c.text, c.title));
  registry.register('csv', (c: ParserContext) => parseCsv(c.text, c.title));
  registry.register('log', (c: ParserContext) => parseTerminal(c.text, c.title));
  registry.register('pdf', (c: ParserContext) => parsePdf(c.bytes, c.title, c.pdfTextExtractor, c.filename));
  registry.register('java', (c: ParserContext) => parseJava(c.text, c.title));
  registry.register(['r'], (c: ParserContext) => parseR(c.text, c.title));
  registry.register(
    ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'ico', 'tif', 'tiff', 'avif', 'heic'],
    (c: ParserContext) => parseImage(c.bytes, c.title),
  );
}

/** Re-export for callers that want a one-off other parser. */
export { parseOther };
