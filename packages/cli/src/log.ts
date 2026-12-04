// ~/.corpus/logs. No secrets logged; lines are redacted via @corpus/engine before write.
import { appendFileSync, mkdirSync } from 'node:fs';
import { redact } from '@corpus/engine';
import { logsDir, logFilePath } from './paths.js';

export function appendLog(line: string, file = logFilePath()): void {
  mkdirSync(logsDir(), { recursive: true });
  const { text } = redact(line);
  appendFileSync(file, `${new Date().toISOString()} ${text}\n`, 'utf8');
}
