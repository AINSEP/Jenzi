import { createPluginContributionRegistry, createPluginProviderHost } from '@jini-ai/plugins/host';
import { bindDefaultObservabilityProviders, defaultObservabilityProviderContracts } from '@jini-ai/server/observability';
import { openDefaultLocalTrace } from '@jini-ai/provider-plugins/observability-sqlite-trace/default';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { lstatSync, readFileSync } from 'node:fs';
import { createNodeAtomicFilesystem, writeFileAtomic } from '@jini-ai/platform/fs';
import { bindStorageRetention } from './retention.ts';
import type { OperationTracker, TraceIds } from '@jini-ai/core/contracts/observability';
import { createErrorCatalog } from '@jini-ai/core/errors/catalog';
import { mintToolErrorId } from '@jini-ai/core/errors/error-id';
import { createErrorReporter, isIncidentId, type ErrorReporter } from '@jini-ai/core/errors/reporter';
import type { Logger } from '@jini-ai/core/primitives';
import { combineObservabilityPorts } from '@jini-ai/diagnostics/observability';
import { runWithErrorReportScope, type ErrorReportScope } from '@jini-ai/diagnostics/observability/node';
import type { ServerLogSourcePort } from '@jini-ai/diagnostics/server-logs/read-server-logs';
import { redactSecretShapes } from '@jini-ai/diagnostics/redaction/secrets-only';
import { parseTraceparent } from '@jini-ai/ui/browser';
import { loggedFailureFields } from '../chat-failure.ts';
import manifest from '../../package.json' with { type: 'json' };
import { createLogBuffer, DEFAULT_MAX_ENTRIES, createRotatingLogFileSink, readLogFileTail, type IncidentLogEntry } from '@jenzi/observability/server';

export { bindMemoryReadTool, memoryToolDefinition, type MemoryPreviews, type MemorySnapshot, type ReadMemorySnapshot } from '@jenzi/observability/server';

export const versions = {
  app: manifest.version,
  jini: (createRequire(import.meta.url)('@jini-ai/core/package.json') as { version: string }).version,
};

type AppIncidentScope = { appId: string; revision?: string };

/** One incident sink per private shell profile. Nothing is exported or captured from stdout. */
export async function createObservability(dataDir: string, crashDumps?: string) {
  const filePath = join(dataDir, 'observability', 'incidents.jsonl');
  const buffer = createLogBuffer({ redact: ({ text }) => redactSecretShapes({ text, policy: {} }).text }, {
    metadata: () => ({ release: 'jenzi@' + versions.app, environment: process.versions.electron ? 'desktop' : 'local' }),
  });
  let file = createRotatingLogFileSink({ filePath });
  buffer.subscribe({ listener: entry => file.write({ entry }) });
  const occurrences = new AsyncLocalStorage<ErrorReportScope & { tracker?: OperationTracker }>();
  const activeTrace = new AsyncLocalStorage<TraceIds>();
  const activeApp = new AsyncLocalStorage<AppIncidentScope>();
  const activeFailure = new AsyncLocalStorage<ReturnType<typeof loggedFailureFields>>();
  const log = (level: 'warn' | 'error'): Logger['error'] => ({ message }, { meta } = {}) => {
    // Only the reporter's own incident header is safe to keep. Its diagnostic can quote
    // arbitrary provider payloads as well as messages, local paths and stack frames.
    if (!isIncidentId(meta?.errorId) || meta?.appVersion !== versions.app) return;
    // Jini groups the message, ignoring labeled correlation IDs. Put the app
    // in that key as well as the metadata used by the scoped log reader.
    const headline = message.replace(' (error ' + meta.errorId + ')', '');
    const app = activeApp.getStore();
    const identity = app ? '\nApp: ' + app.appId : '';
    buffer.append({ level, source: 'server', message: headline + identity + '\ncorrelationId: ' + meta.errorId, metadata: {
      errorId: meta.errorId, appVersion: versions.app, jiniVersion: versions.jini, ...activeTrace.getStore(), ...app, ...activeFailure.getStore(),
    } });
  };
  const reporting = {
    ids: { newId: () => mintToolErrorId({ randomHex: ({ bytes }) => randomBytes(bytes).toString('hex') }) },
    clock: { nowMs: Date.now },
    logger: { warn: log('warn'), error: log('error') },
    catalog: createErrorCatalog({ sentences: [], scopes: [] }),
    versions,
  };
  // Keep store failures out of the failing provider.
  const localReporter = createErrorReporter({ ...reporting, observability: combineObservabilityPorts({ ports: [] }) });
  const onFailure = (error: unknown) => {
    localReporter.record({ error, operation: 'jenzi.trace', step: 'Write SQLite trace' }, { tracker: 'skip' });
  };
  const override = process.env.JENZI_TRACE_SQLITE;
  let path: string | undefined;
  let tagged: Awaited<ReturnType<typeof import('./sqlite-trace.ts')['startSqliteTrace']>> | undefined;
  if (override) {
    try {
      const { validateTraceOverride, startSqliteTrace } = await import('./sqlite-trace.ts');
      path = validateTraceOverride(override, dataDir);
      // The default opener cannot attach the scenario and commit used by existing eval artifacts.
      if (process.env.JENZI_TRACE_SCENARIO) tagged = await startSqliteTrace(path, dataDir, onFailure);
    } catch (error) { onFailure(error); }
  }
  const host = createPluginProviderHost({ contributions: createPluginContributionRegistry({}),
    contracts: defaultObservabilityProviderContracts });
  let enabled = false;
  let pruneTrace = async (_before: number) => 0;
  const bound = await bindDefaultObservabilityProviders({ appName: 'jenzi', dataDir, host,
    openLocalTrace(required, options) {
      if (override && (!path || (process.env.JENZI_TRACE_SCENARIO && !tagged))) return;
      const local = tagged
        ? { observability: tagged.port, aiTraceSink: tagged.ai.sink, close: tagged.dispose }
        : openDefaultLocalTrace(required, override ? options : { ...options, retention: false });
      if (!override && local && 'clear' in local) {
        const clear = local.clear;
        pruneTrace = async before => (await clear({ before })).removed;
      }
      enabled = local !== undefined;
      return local;
    },
  }, {}, { path });
  const outbound = bound.observability;
  const sqlite = enabled ? {
    ai: { sink: bound.aiTraceSink, onFailure, exactSecrets: tagged?.ai.exactSecrets ?? Object.entries(process.env).flatMap(([key, value]) =>
      value && /(?:_KEY|_TOKEN|_SECRET|_PASSWORD)$/i.test(key) ? [value] : []) },
    dispose: () => bound.close().finally(() => host.dispose({})),
  } : undefined;
  const coreReporter = createErrorReporter({ ...reporting, observability: outbound });
  function trace<T>(tracker: OperationTracker | undefined, work: () => T): T {
    let ids: TraceIds | undefined;
    try { ids = tracker?.traceIds?.(); } catch { /* A tracker cannot break reporting. */ }
    return ids && /^[0-9a-f]{32}$/i.test(ids.traceId) && /^[0-9a-f]{16}$/i.test(ids.spanId)
      ? activeTrace.run({ traceId: ids.traceId, spanId: ids.spanId }, work) : work();
  }
  const reporter: ErrorReporter = {
    ...coreReporter,
    record(input, options) {
      const occurrence = occurrences.getStore();
      const tracker = input.tracker ?? occurrence?.tracker;
      return activeFailure.run(loggedFailureFields(input.error), () =>
        trace(tracker, () => coreReporter.record({ ...input, tracker }, { occurrence, ...options })));
    },
    describe: (input, options) => activeFailure.run(loggedFailureFields(input.error), () =>
      trace(input.tracker, () => coreReporter.describe(input, { occurrence: occurrences.getStore(), ...options }))),
  };
  function ingress<T>(work: () => T, tracker?: OperationTracker): T {
    const scope = { reported: false, tracker };
    // MCP crosses a loopback HTTP boundary. Restore the authenticated run for nested spans.
    const enter = () => occurrences.run(scope, () => runWithErrorReportScope({ scope, work }));
    return tracker ? tracker.run(enter) : enter();
  }
  // A missing or malformed header runs the work unchanged.
  function withTraceparent<T>(header: unknown, work: () => T): T {
    const ids = typeof header === 'string' ? parseTraceparent({ value: header }) : undefined;
    return ids ? activeTrace.run(ids, work) : work();
  }
  // jini-first: glue — Correlate the renderer receipt with the private Jenzi incident log.
  function recordRendererFault({ route, requireStored = true }: { route?: string; requireStored?: boolean } = {}) {
    const ingressId = randomBytes(16).toString('hex');
    const spanId = randomBytes(8).toString('hex');
    const { errorId } = activeTrace.run({ traceId: ingressId, spanId }, () => ingress(() =>
      reporter.record({ error: new Error('Renderer fault'),
        step: route ? `Run Jenzi renderer (type: error, route: ${route})` : 'Run Jenzi renderer', operation: 'jenzi.ui' }, { tracker: 'skip' })));
    if (requireStored && !file.isHealthy()) throw new Error('Renderer fault could not be stored.');
    return { ingressId, errorId };
  }
  function recordDesktopCrash({ processType, reason, exitCode }: {
    processType: string; reason: string; exitCode: number;
  }) {
    const errorId = reporting.ids.newId();
    buffer.append({ level: 'error', source: 'server',
      message: `[incident] Desktop ${processType} process (${reason}, exit code ${exitCode}) failed
correlationId: ${errorId}`,
      metadata: { errorId, appVersion: versions.app, jiniVersion: versions.jini, exitCode },
    });
  }
  let retainedSince = Number.NEGATIVE_INFINITY;
  function pruneIncidents(before: number) {
    if (!lstatSync(dirname(filePath), { throwIfNoEntry: false })?.isDirectory()) return 0;
    let removed = 0;
    try {
      for (const path of [filePath, filePath + '.1']) removed += pruneIncidentFile(path, before);
    } finally {
      // Reopen the sink after rewriting so rotation uses the current file size.
      file = createRotatingLogFileSink({ filePath });
      retainedSince = Math.max(retainedSince, before);
    }
    return removed;
  }
  const retention = bindStorageRetention(dataDir, { crashDumps, pruneIncidents, pruneTrace,
    reportError: error => localReporter.record({ error, step: 'Clear expired local diagnostics', operation: 'storage.retention' }),
  });
  function read(): readonly IncidentLogEntry[] | null {
    const memory = buffer.entries().filter(row => Date.parse(row.at) >= retainedSince);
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
  const status = () => ({ enabled, serviceName: enabled ? 'jenzi' : null, canSendTestError: false,
    exportEnabled: false, capturing: source(activeApp.getStore()?.appId).read().capturing });
  return { reporter, outbound, ingress, withTraceparent, recordRendererFault, recordDesktopCrash, source, status, sqlite, retention,
    async close() {
      await retention.runner.stop();
      await (sqlite?.dispose() ?? bound.close().finally(() => host.dispose({})));
    },
    withApp: <T>(app: AppIncidentScope | undefined, work: () => T) => app ? activeApp.run(app, work) : work(),
  };
}

export type ShellObservability = Awaited<ReturnType<typeof createObservability>>;

/** Preserve recent entries and their exact JSONL format for the existing incident reader. */
function pruneIncidentFile(filePath: string, before: number) {
  const stat = lstatSync(filePath, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.nlink !== 1) return 0;
  const lines = readFileSync(filePath, 'utf8').trimEnd().split('\n');
  const kept = lines.filter(line => {
    try { return !(Date.parse(JSON.parse(line)?.at) < before); }
    catch { return true; } // Keep a damaged line for diagnosis whenever its age is unknown.
  });
  if (kept.length === lines.length) return 0;
  writeFileAtomic({ filePath, fs: createNodeAtomicFilesystem({}), content: kept.length ? kept.join('\n') + '\n' : '' },
    { mode: 0o600, refuseSymlink: true });
  return lines.length - kept.length;
}
