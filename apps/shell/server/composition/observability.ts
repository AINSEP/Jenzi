import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { OperationTracker, TraceIds } from '@jini-ai/core/contracts/observability';
import { createErrorCatalog } from '@jini-ai/core/errors/catalog';
import { mintToolErrorId } from '@jini-ai/core/errors/error-id';
import { createErrorReporter, isIncidentId, type ErrorReporter } from '@jini-ai/core/errors/reporter';
import type { Logger } from '@jini-ai/core/primitives';
import { combineObservabilityPorts } from '@jini-ai/diagnostics/observability';
import { runWithErrorReportScope, type ErrorReportScope } from '@jini-ai/diagnostics/observability/node';
import type { ServerLogSourcePort } from '@jini-ai/diagnostics/server-logs/read-server-logs';
import { redactSecretShapes } from '@jini-ai/diagnostics/redaction/secrets-only';
import manifest from '../../package.json' with { type: 'json' };
import { createLogBuffer, DEFAULT_MAX_ENTRIES, createRotatingLogFileSink, readLogFileTail, type IncidentLogEntry } from '@jenzi/observability/server';

export { bindMemoryReadTool, memoryToolDefinition, type MemoryPreviews, type ReadMemorySnapshot } from '@jenzi/observability/server';

export const versions = {
  app: manifest.version,
  jini: JSON.parse(readFileSync(new URL('../package.json', import.meta.resolve('@jini-ai/core')), 'utf8')).version as string,
};

type AppIncidentScope = { appId: string; revision?: string };

/** One incident sink per private shell profile. Nothing is exported or captured from stdout. */
export function createObservability(dataDir: string) {
  const filePath = join(dataDir, 'observability', 'incidents.jsonl');
  const buffer = createLogBuffer({ redact: ({ text }) => redactSecretShapes({ text, policy: {} }).text }, {
    metadata: () => ({ release: 'jenzi@' + versions.app, environment: process.versions.electron ? 'desktop' : 'local' }),
  });
  const file = createRotatingLogFileSink({ filePath });
  buffer.subscribe({ listener: entry => file.write({ entry }) });
  const occurrences = new AsyncLocalStorage<ErrorReportScope>();
  const activeTrace = new AsyncLocalStorage<TraceIds>();
  const activeApp = new AsyncLocalStorage<AppIncidentScope>();
  const log = (level: 'warn' | 'error'): Logger['error'] => ({ message }, { meta } = {}) => {
    // Only the reporter's own incident header is safe to keep. Its diagnostic can quote
    // arbitrary provider payloads as well as messages, local paths and stack frames.
    if (!isIncidentId(meta?.errorId) || meta?.appVersion !== versions.app) return;
    // Jini groups stable headlines, ignoring labeled correlation IDs. Copy still includes the exact reference.
    const headline = message.replace(' (error ' + meta.errorId + ')', '');
    buffer.append({ level, source: 'server', message: headline + '\ncorrelationId: ' + meta.errorId, metadata: {
      errorId: meta.errorId, appVersion: versions.app, jiniVersion: versions.jini, ...activeTrace.getStore(), ...activeApp.getStore(),
    } });
  };
  const outbound = combineObservabilityPorts({ ports: [] });
  const coreReporter = createErrorReporter({
    ids: { newId: () => mintToolErrorId({ randomHex: ({ bytes }) => randomBytes(bytes).toString('hex') }) },
    clock: { nowMs: Date.now },
    logger: { warn: log('warn'), error: log('error') },
    observability: outbound,
    catalog: createErrorCatalog({ sentences: [], scopes: [] }),
    versions,
  });
  function trace<T>(tracker: OperationTracker | undefined, work: () => T): T {
    let ids: TraceIds | undefined;
    try { ids = tracker?.traceIds?.(); } catch { /* A tracker cannot break reporting. */ }
    return ids && /^[0-9a-f]{32}$/i.test(ids.traceId) && /^[0-9a-f]{16}$/i.test(ids.spanId)
      ? activeTrace.run({ traceId: ids.traceId, spanId: ids.spanId }, work) : work();
  }
  const reporter: ErrorReporter = {
    ...coreReporter,
    record: (input, options) => trace(input.tracker, () => coreReporter.record(input, {
      occurrence: occurrences.getStore(), ...options,
    })),
    describe: (input, options) => trace(input.tracker, () => coreReporter.describe(input, {
      occurrence: occurrences.getStore(), ...options,
    })),
  };
  function ingress<T>(work: () => T): T {
    const scope: ErrorReportScope = { reported: false };
    return occurrences.run(scope, () => runWithErrorReportScope({ scope, work }));
  }
  function read(): readonly IncidentLogEntry[] | null {
    const memory = buffer.entries();
    try {
      const disk = readLogFileTail({ filePath }, { maxEntries: DEFAULT_MAX_ENTRIES });
      if (file.isHealthy()) return disk ?? memory;
      if (!disk) return memory.length ? memory : null;
      const persisted = new Set(disk.map(row => (row as IncidentLogEntry).errorId).filter(Boolean));
      return [...disk, ...memory.filter(row => !persisted.has(row.errorId))].slice(-DEFAULT_MAX_ENTRIES);
    } catch {
      return memory.length ? memory : null;
    }
  }
  function source(appId?: string): ServerLogSourcePort {
    return { read: () => {
      const rows = read();
      return {
        entries: appId ? rows?.filter(row => row.appId === appId) ?? [] : rows ?? [],
        capturing: file.isHealthy() && rows !== null,
      };
    } };
  }
  const status = () => ({ enabled: false, serviceName: null, canSendTestError: false,
    exportEnabled: false, capturing: source(activeApp.getStore()?.appId).read().capturing });
  return { reporter, outbound, ingress, source, status,
    withApp: <T>(app: AppIncidentScope | undefined, work: () => T) => app ? activeApp.run(app, work) : work(),
  };
}

export type ShellObservability = ReturnType<typeof createObservability>;
