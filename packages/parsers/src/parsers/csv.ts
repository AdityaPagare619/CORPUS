// CSV parser. Header + rowcount + inferred dtypes over first-20 rows. NO raw rows emitted.
import { CSV_INFER_ROWS, type RawParse } from '../types.js';

export type DType = 'integer' | 'float' | 'boolean' | 'string' | 'empty';

/** Parse CSV into rows (handles quotes, embedded commas, embedded newlines, CRLF). */
export function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const s = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      continue;
    }
    if (ch === ',') {
      row.push(field);
      field = '';
      continue;
    }
    if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      continue;
    }
    field += ch;
  }
  // last field/row
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  // drop trailing empty row
  if (rows.length && rows[rows.length - 1]!.every((c) => c === '')) rows.pop();
  return rows;
}

const INT_RE = /^[+-]?\d+$/;
const FLOAT_RE = /^[+-]?(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?$/;

function inferCell(v: string): DType {
  const t = v.trim();
  if (t === '') return 'empty';
  const l = t.toLowerCase();
  if (l === 'true' || l === 'false') return 'boolean';
  if (INT_RE.test(t)) return 'integer';
  if (FLOAT_RE.test(t)) return 'float';
  return 'string';
}

function inferColumn(values: string[]): DType {
  let hasFloat = false;
  let hasInt = false;
  let hasBool = false;
  let hasString = false;
  let hasEmpty = false;
  for (const v of values) {
    const d = inferCell(v);
    if (d === 'empty') hasEmpty = true;
    else if (d === 'float') hasFloat = true;
    else if (d === 'integer') hasInt = true;
    else if (d === 'boolean') hasBool = true;
    else hasString = true;
  }
  if (hasString) return 'string';
  if (hasFloat && hasInt) return 'float';
  if (hasFloat) return 'float';
  if (hasInt) return 'integer';
  if (hasBool) return 'boolean';
  return 'empty';
}

export function parseCsv(rawText: string, title: string): RawParse {
  const rows = parseCsvRows(rawText);
  const header = rows.length ? rows[0]! : [];
  const dataRows = rows.slice(1);
  const width = header.length;

  // normalize row widths; never emit raw row content.
  const sample = dataRows.slice(0, CSV_INFER_ROWS);
  const dtypes: DType[] = [];
  const headerNames = header.map((h, i) => (h.trim() === '' ? `col${i + 1}` : h.trim()));

  for (let c = 0; c < width; c++) {
    const colValues = sample.map((r) => (c < r.length ? (r[c] ?? '') : ''));
    dtypes.push(inferColumn(colValues));
  }

  const rowCount = dataRows.filter((r) => !(r.length === 1 && r[0] === '')).length;

  const columns = headerNames.map((name, i) => ({ name, dtype: dtypes[i] ?? 'empty' }));
  const lines = [
    `CSV table: ${title}`,
    `columns: ${width}`,
    `rows: ${rowCount} (excluding header)`,
    'header: ' + (headerNames.join(', ') || '(none)'),
    'dtypes: ' + (columns.map((c) => `${c.name}:${c.dtype}`).join(', ') || '(none)'),
    `dtype inference sampled first ${Math.min(CSV_INFER_ROWS, rowCount)} data rows; no raw rows included.`,
  ];

  return {
    kind: 'csv',
    title,
    text: lines.join('\n'),
    evidence: rowCount > 0 || width > 0 ? 'proof' : 'claimed',
    meta: {
      header: headerNames,
      rowCount,
      dtypes: columns,
      first20: Math.min(CSV_INFER_ROWS, rowCount),
      noRawRows: true,
    },
  };
}
