// Terminal / log parser. kind='log'. Proof ONLY on explicit exit-0; fatal/nonzero -> none.
import { normalizeErrorSig } from '@corpus/engine';
import type { RawParse } from '../types.js';

/** Commands we surface in `meta.commands` (requirement list + common tools). */
const KNOWN_COMMANDS = [
  'hdfs', 'hive', 'spark-submit', 'python', 'python3', 'mysql', 'psql', 'kafka',
  'kafka-topics', 'javac', 'java', 'git', 'docker', 'awk', 'grep', 'sed', 'cat',
  'ls', 'cd', 'mkdir', 'rm', 'cp', 'mv', 'echo', 'export', 'sudo', 'curl', 'wget',
  'npm', 'npx', 'node', 'make', 'cmake', 'bash', 'sh', 'ssh', 'scp', 'tar', 'unzip',
];

const CMD_RE = new RegExp(`(?:^|[\\s;|&(]|\\$\\s)(${KNOWN_COMMANDS.map(escapeRe).join('|')})(?=\\s|$|;|\\||&)`, 'g');

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const EXIT_PATTERNS: RegExp[] = [
  /\bexit(?:\s+code)?\s*[:=]?\s*(\d+)/gi,
  /\[exit\s+(\d+)\]/gi,
  /\bexited\s+with\s+(?:code\s+|status\s+)?(\d+)/gi,
  /\breturn\s+code\s*[:=]?\s*(\d+)/gi,
  /\bstatus\s*[:=]\s*(\d+)/gi,
  /\bcode\s*[:=]\s*(\d+)/gi,
  // `$ echo $?` followed on the next line by a bare integer (shell idiom for last status)
  /\$\?\s*\n\s*(\d+)/g,
];

const FATAL_RE = /\b(fatal|panic|traceback|segmentation fault|core dumped|command not found|permission denied)\b/i;
const ERROR_LINE_RE = /\b(error|err|failed|failure|exception|fatal|traceback)\b/i;

function extractExitCodes(text: string): number[] {
  const codes: number[] = [];
  for (const re of EXIT_PATTERNS) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const n = Number(m[1]);
      if (Number.isFinite(n)) codes.push(n);
    }
  }
  return codes;
}

function extractCommands(text: string): string[] {
  const found = new Set<string>();
  CMD_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = CMD_RE.exec(text)) !== null) {
    if (m[1]) found.add(m[1]);
  }
  // Also capture prompt-prefixed commands: `$ foo ...`, `# foo ...`, `user@host:~$ foo`
  for (const line of text.split('\n')) {
    const pm = /(?:^|[$#>]\s*)([A-Za-z0-9_./-]+)(?:\s|$)/.exec(line.trim());
    if (pm && pm[1] && (line.includes('$') || line.includes('#'))) {
      // only add if it's a real prompt command, not output
    }
  }
  return [...found];
}

/** Heuristic: does this look like a terminal session / log rather than prose? */
export function looksLikeTerminal(text: string): boolean {
  let signals = 0;
  if (/(^|\n)\s*\$\s+\S/.test(text)) signals++; // `$ cmd` prompts
  if (/\bexit\s+(?:code\s+)?\d+/i.test(text)) signals++;
  if (/\[exit\s+\d+\]/i.test(text)) signals++;
  if (/\$\?/.test(text)) signals++;
  const cmdLine = new RegExp(`(^|\\n)\\s*(?:${KNOWN_COMMANDS.map(escapeRe).join('|')})\\s`, 'i');
  if (cmdLine.test(text)) signals++;
  if (/\b(?:fatal|traceback|command not found|permission denied)\b/i.test(text)) signals++;
  return signals >= 2;
}

export function parseTerminal(rawText: string, title: string): RawParse {
  const exitCodes = extractExitCodes(rawText);
  const commands = extractCommands(rawText);

  const hasExplicitZero = exitCodes.includes(0);
  const hasNonZero = exitCodes.some((c) => c !== 0);
  const hasFatal = FATAL_RE.test(rawText);

  // exit 0 -> proof; otherwise none. (no fatal + nonzero -> none; fatal -> none.)
  const evidence = hasExplicitZero && !hasFatal ? 'proof' : 'none';

  // error signature from the last error-looking line.
  const errorLines = rawText.split('\n').filter((l) => ERROR_LINE_RE.test(l));
  const lastError = errorLines.length ? errorLines[errorLines.length - 1]! : '';
  const errorSignature = lastError.trim() ? normalizeErrorSig(lastError) : undefined;

  const lastExitCode = exitCodes.length ? exitCodes[exitCodes.length - 1] : undefined;

  const meta: NonNullable<RawParse['meta']> = {
    commands,
    ...(lastExitCode !== undefined ? { exitCode: lastExitCode } : {}),
    ...(hasNonZero ? { hasNonZeroExit: true } : {}),
    ...(hasFatal ? { hasFatal: true } : {}),
    ...(errorSignature ? { errorSignature } : {}),
  };

  return { kind: 'log', title, text: rawText, evidence, meta };
}
