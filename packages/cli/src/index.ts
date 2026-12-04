// @corpus/cli public API (also used programmatically).
export { runCli, parseArgs, CLI_VERSION } from './cli.js';
export { initConfig, loadConfig, saveConfig } from './config.js';
export { createWatcher, createChokidarDriver, createPollingDriver, buildChokidarOptions, AWAIT_WRITE_FINISH_STABILITY_MS, AWAIT_WRITE_FINISH_POLL_MS } from './watcher.js';
export { ingestFile, sanitizeOrigin } from './ingest.js';
export type { IngestOptions, IngestResult } from './ingest.js';
export { formatIngestSuccess, formatIngestFailure, formatQueuedOffline, clockHHMM } from './report.js';
export type { IngestReport, ReportLevel } from './report.js';
export { computeEditDelta } from './delta.js';
export { sha256String, sha256Bytes } from './hash.js';
export {
  isIgnoredPath, isAllowlisted, isTooLarge, shouldWatch,
  DEFAULT_IGNORE_DIRS, DEFAULT_IGNORE_GLOBS, DEFAULT_ALLOWLIST_EXTS, MAX_FILE_BYTES,
} from './ignore.js';
export { withEbusyRetry, readFileWithRetry, RETRY_DELAYS_MS, RETRYABLE_CODES } from './ebusy.js';
export { enqueue, readQueue, pendingQueue, drainQueue, clearQueue, queueDepth, deterministicIdemKey, QUEUE_FLUSH_MS } from './queue.js';
export type { QueueEntry } from './queue.js';
export { postItem, healthCheck, flushQueue, normalizeQueuedPayload, normalizeIngestEndpoint, DEFAULT_TIMEOUT_MS, HEALTH_TIMEOUT_MS } from './transport.js';
export type { PostResult, FetchLike, RemoteOptions } from './transport.js';
export type { RemoteTarget } from './ingest.js';
export { saveHealth, loadHealth } from './health.js';
export type { CorpusHealth } from './health.js';
export { appendLog } from './log.js';
export { installShellHook } from './hooks.js';
export { corpusHome, configPath, queuePath, statePath, logsDir, logFilePath } from './paths.js';
