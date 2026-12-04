// SQL / HiveQL parser. Statements, clauses, tables. kind='sql', evidence='none'.
import type { RawParse } from '../types.js';

const CLAUSE_KEYWORDS = [
  'WITH', 'SELECT', 'DISTINCT', 'FROM', 'WHERE', 'JOIN', 'INNER JOIN', 'LEFT JOIN', 'RIGHT JOIN',
  'FULL JOIN', 'LEFT OUTER JOIN', 'RIGHT OUTER JOIN', 'FULL OUTER JOIN', 'CROSS JOIN', 'ON', 'GROUP BY',
  'ORDER BY', 'HAVING', 'LIMIT', 'OFFSET', 'UNION', 'UNION ALL', 'INSERT INTO', 'VALUES', 'UPDATE', 'SET',
  'DELETE FROM', 'CREATE TABLE', 'CREATE VIEW', 'CREATE OR REPLACE VIEW', 'DROP TABLE', 'ALTER TABLE',
  'AND', 'OR', 'NOT', 'IN', 'EXISTS', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'AS',
];

const CLAUSE_SET = new Set(CLAUSE_KEYWORDS);

/** Strip string literals + line/block comments so keyword scanning isn't fooled. */
function scrub(sql: string): string {
  return sql
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/'(?:[^']|'')*'/g, "''")
    .replace(/"(?:[^"]|"")*"/g, '""');
}

/** Split into statements on `;`, ignoring `;` inside string literals. */
function splitStatements(sql: string): string[] {
  const out: string[] = [];
  let buf = '';
  let inS = false;
  let inD = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i]!;
    if (ch === "'" && !inD) {
      if (inS && sql[i + 1] === "'") {
        buf += "''";
        i++;
        continue;
      }
      inS = !inS;
      buf += ch;
      continue;
    }
    if (ch === '"' && !inS) {
      inD = !inD;
      buf += ch;
      continue;
    }
    if (ch === ';' && !inS && !inD) {
      if (buf.trim()) out.push(buf.trim());
      buf = '';
      continue;
    }
    buf += ch;
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}

const TABLE_RES: RegExp[] = [
  /\bFROM\s+([A-Za-z0-9_.`"$]+)/gi,
  /\bJOIN\s+([A-Za-z0-9_.`"$]+)/gi,
  /\bINSERT\s+INTO\s+([A-Za-z0-9_.`"$]+)/gi,
  /\bUPDATE\s+([A-Za-z0-9_.`"$]+)/gi,
  /\bCREATE\s+(?:OR\s+REPLACE\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([A-Za-z0-9_.`"$]+)/gi,
  /\bCREATE\s+(?:OR\s+REPLACE\s+)?VIEW\s+(?:IF\s+NOT\s+EXISTS\s+)?([A-Za-z0-9_.`"$]+)/gi,
  /\bDELETE\s+FROM\s+([A-Za-z0-9_.`"$]+)/gi,
  /\bALTER\s+TABLE\s+([A-Za-z0-9_.`"$]+)/gi,
  /\bDROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?([A-Za-z0-9_.`"$]+)/gi,
  // Hive: INSERT OVERWRITE TABLE x ; LOAD DATA ... INTO TABLE x
  /\bOVERWRITE\s+TABLE\s+([A-Za-z0-9_.`"$]+)/gi,
  /\bINTO\s+TABLE\s+([A-Za-z0-9_.`"$]+)/gi,
];

function cleanIdent(id: string): string {
  return id.replace(/[`"]/g, '');
}

function extractClauses(scrubbed: string): string[] {
  const found = new Set<string>();
  const upper = scrubbed.toUpperCase();
  // longest-first so 'LEFT OUTER JOIN' wins over 'JOIN'
  for (const kw of [...CLAUSE_SET].sort((a, b) => b.length - a.length)) {
    const re = new RegExp(`\\b${kw.replace(/ /g, '\\s+')}\\b`, 'i');
    if (re.test(upper)) found.add(kw);
  }
  return [...found];
}

function extractTables(scrubbed: string): string[] {
  const tables = new Set<string>();
  for (const re of TABLE_RES) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(scrubbed)) !== null) {
      const t = cleanIdent(m[1] ?? '');
      if (t) tables.add(t);
    }
  }
  return [...tables];
}

export function parseSql(rawText: string, title: string): RawParse {
  const scrubbed = scrub(rawText);
  const statements = splitStatements(rawText);
  const clauses = extractClauses(scrubbed);
  const tables = extractTables(scrubbed);

  return {
    kind: 'sql',
    title,
    text: rawText,
    evidence: 'none',
    meta: {
      statementCount: statements.length,
      statements,
      clauses,
      tables,
    },
  };
}
