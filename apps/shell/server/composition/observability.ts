import { createPluginContributionRegistry, createPluginProviderHost } from '@jini-ai/plugins/host';
import { bindDefaultObservabilityProviders, defaultObservabilityProviderContracts } from '@jini-ai/server/observability';
import { openDefaultLocalTrace } from '@jini-ai/provider-plugins/observability-sqlite-trace/default';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createObservabilityServer } from '@jini-ai/observability/server';
import type { AppStartupStepSignal, FatalCrashReporter, ProcessCrashSignal } from '@jini-ai/core/contracts/observability-module';
import { randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { OperationTracker, TraceIds } from '@jini-ai/core/contracts/observability';
import { settleTracker } from '@jini-ai/core/errors/idioms';
import { pagePaths } from '../../src/shared/shell-pages.ts';
import { createErrorCatalog } from '@jini-ai/core/errors/catalog';
import { mintToolErrorId } from '@jini-ai/core/errors/error-id';
import { createErrorReporter, endOnce, isIncidentId, startOperation, type ErrorReporter } from '@jini-ai/core/errors/reporter';
import type { Logger } from '@jini-ai/core/primitives';
import { combineObservabilityPorts } from '@jini-ai/diagnostics/observability';
import { runWithErrorReportScope, type ErrorReportScope } from '@jini-ai/diagnostics/observability/node';
import type { ServerLogSourcePort } from '@jini-ai/diagnostics/server-logs/read-server-logs';
import { redactSecretShapes } from '@jini-ai/diagnostics/redaction/secrets-only';
import { parseTraceparent } from '@jini-ai/ui/browser';
import { createLogBuffer, createRotatingLogFileSink, hostLogFields, readLogFileEntries, type LogEntry, type LogInput } from '@jini-ai/observability/log-file';
import type { ServerLogEntry } from '@jini-ai/core/contracts/site/platform-server-logs';
import { phoneStartCause } from '@jenzi/preview/server';
import { loggedFailureFields } from '../chat-failure.ts';
import { buildCommit } from './build-commit.ts';
import manifest from '../../package.json' with { type: 'json' };

export { bindMemoryReadTool, memoryToolDefinition, type MemoryPreviews, type MemorySnapshot, type ReadMemorySnapshot } from '@jenzi/observability/server';

export const versions = {
  app: manifest.version,
  jini: (createRequire(import.meta.url)('@jini-ai/core/package.json') as { version: string }).version,
};

type UsageEvent = 'app_started' | 'screen_opened' | 'app_opened' | 'app_created'
  | 'chat_message_sent' | 'preview_opened' | 'publish_started' | 'export_started';

type AppIncidentScope = { appId: string; revision?: string };
type IncidentFields = { appVersion: string; jiniVersion: string } & Partial<AppIncidentScope> & ReturnType<typeof loggedFailureFields>;
type IncidentLogEntry = ServerLogEntry & Partial<IncidentFields>;

// Compatibility with the previous writer workaround:
// jini-first: glue — Jini's log writer keeps only its own record keys, so Jenzi's incident facts are saved under `fields`.
/** Lines saved before `fields` hold the same facts at the top level and pass through unchanged. */
function incidentRow({ fields, ...line }: LogEntry & { fields?: Partial<IncidentFields> }) {
  return { ...line, ...fields } as IncidentLogEntry;
}

/** One incident sink per private shell profile. Nothing is exported or captured from stdout. */
export async function createObservability(dataDir: string, importSavedCrashes?: (fatal: FatalCrashReporter) => void) {
  const filePath = join(dataDir, 'observability', 'incidents.jsonl');
  const redact = ({ text }: { text: string }) => redactSecretShapes({ text, policy: {} }).text;
  const buffer = createLogBuffer({ redact, maxMessageLength: 8_000 });
  const file = createRotatingLogFileSink({ filePath }, { redact });
  buffer.subscribe({ listener: entry => { file.write({ entry, extra: hostLogFields({ record: entry }) }); } });
  function keep(line: Pick<LogInput, 'level' | 'message' | 'errorId' | 'traceId' | 'spanId'> & Partial<IncidentFields> & { source?: 'page' }) {
    const input = { source: 'server', ...line, release: 'jenzi@' + versions.app,
      environment: process.versions.electron ? 'desktop' : 'local',
      appVersion: versions.app, jiniVersion: versions.jini };
    buffer.append(input);
  }
  const occurrences = new AsyncLocalStorage<ErrorReportScope & { tracker?: OperationTracker }>();
  const activeTrace = new AsyncLocalStorage<TraceIds | ({ source: 'page' } & Partial<TraceIds>)>();
  const activeApp = new AsyncLocalStorage<AppIncidentScope>();
  const activeFailure = new AsyncLocalStorage<ReturnType<typeof failureFacts>>();
  function failureFacts(error: unknown) {
    return { fields: loggedFailureFields(error), phoneCause: phoneStartCause(error) };
  }
  const log = (level: 'warn' | 'error'): Logger['error'] => ({ message }, { meta } = {}) => {
    // The reporter's diagnostic can quote arbitrary payloads, paths and stack frames.
    // Keep its header and any cause built from trusted phone runtime facts.
    if (!isIncidentId(meta?.errorId) || meta?.appVersion !== versions.app) return;
    // Jini groups the message, ignoring labeled correlation IDs. Put the app
    // in that key as well as the metadata used by the scoped log reader.
    const headline = message.replace(' (error ' + meta.errorId + ')', '');
    const app = activeApp.getStore();
    const identity = app ? '\nApp: ' + app.appId : '';
    const failure = activeFailure.getStore();
    const cause = failure?.phoneCause ? '\nCause: ' + failure.phoneCause : '';
    keep({ level, message: headline + identity + cause + '\ncorrelationId: ' + meta.errorId,
      errorId: meta.errorId, ...activeTrace.getStore(), ...app, ...failure?.fields });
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
  let localTrace: ReturnType<typeof openDefaultLocalTrace>;
  const bound = await bindDefaultObservabilityProviders({ appName: 'jenzi', dataDir, host,
    openLocalTrace(required, options) {
      if (override && (!path || (process.env.JENZI_TRACE_SCENARIO && !tagged))) return;
      const local = tagged
        ? { observability: tagged.port, aiTraceSink: tagged.ai.sink, close: tagged.dispose }
        : (localTrace = openDefaultLocalTrace(required, { ...options,
          appVersion: versions.app, commit: buildCommit(), processRole: 'main', recordAiCost: true, localProductAnalytics: true,
          retention: { maxAgeMs: 60 * 24 * 60 * 60 * 1000, maxBytes: 250 * 1024 * 1024 },
          onFailure: ({ error }) => onFailure(error),
        }));
      enabled = local !== undefined;
      return local;
    },
  }, {}, { path });
  const store = localTrace;
  if (store?.fatal) importSavedCrashes?.(store.fatal);
  // The provider owns the store. The Jini server adapter owns process sampling and its timers.
  const server = createObservabilityServer({ appName: 'jenzi', dataDir,
    openStore: () => store && { ...store, close: async () => {} },
  }, { warnings: false, store: { onFailure: ({ error }) => onFailure(error) } });
  function recordUsage(name: UsageEvent) {
    settleTracker({ end: () => server.recorder.productAnalytics?.capture({ name, userId: 'anonymous' }) });
  }
  recordUsage('app_started');
  const traceSignals = store && {
    ...server.recorder,
    record(signal: Parameters<typeof server.recorder.record>[0]) {
      server.recorder.record(signal);
      if (signal.kind !== 'page_paint') return;
      recordUsage('screen_opened');
      if (signal.page === pagePaths.workspace) recordUsage('app_opened');
    },
  };
  const outbound = bound.observability;
  const sqlite = enabled ? {
    ai: { sink: bound.aiTraceSink, onFailure, exactSecrets: tagged?.ai.exactSecrets ?? Object.entries(process.env).flatMap(([key, value]) =>
      value && /(?:_KEY|_TOKEN|_SECRET|_PASSWORD)$/i.test(key) ? [value] : []) },
    dispose: () => bound.close().finally(() => host.dispose({})),
  } : undefined;
  const coreReporter = createErrorReporter({ ...reporting, observability: outbound });
  function trace<T>(tracker: OperationTracker | undefined, work: () => T): T {
    // A page fault keeps its source while the request IDs are filled in.
    const current = activeTrace.getStore();
    let ids: Partial<TraceIds> | undefined;
    try { ids = tracker?.traceIds?.() ?? current ?? outbound.activeTraceIds?.(); } catch { /* A tracker cannot break reporting. */ }
    const { traceId, spanId } = ids ?? {};
    return traceId && spanId && /^[0-9a-f]{32}$/i.test(traceId) && /^[0-9a-f]{16}$/i.test(spanId)
      ? activeTrace.run({ ...current, traceId, spanId }, work) : work();
  }
  const reporter: ErrorReporter = {
    ...coreReporter,
    record(input, options) {
      const occurrence = occurrences.getStore();
      const tracker = input.tracker ?? occurrence?.tracker;
      return activeFailure.run(failureFacts(input.error), () =>
        trace(tracker, () => coreReporter.record({ ...input, tracker }, { occurrence, ...options })));
    },
    describe: (input, options) => activeFailure.run(failureFacts(input.error), () =>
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
    const tracker = startOperation({ observability: outbound, name: 'jenzi.ui' });
    try {
      const ids = enabled ? tracker.traceIds?.() : undefined;
      const { errorId } = activeTrace.run({ source: 'page', ...ids }, () => ingress(() =>
        reporter.record({ error: new Error('Renderer fault'),
          step: route ? `Run Jenzi renderer (type: error, route: ${route})` : 'Run Jenzi renderer', operation: 'jenzi.ui' }, { tracker: 'skip' })));
      if (requireStored && !file.isHealthy()) throw new Error('Renderer fault could not be stored.');
      return { ingressId: ids?.traceId ?? randomBytes(16).toString('hex'), errorId };
    } finally {
      endOnce({ tracker, verdict: { outcome: 'failed', failed: true } });
    }
  }
  // jini-first: glue — map the outcomes of Jenzi-owned processes to Jini's crash signal.
  function recordCrash({ role, reason, exitCode, lastOperation }: Pick<ProcessCrashSignal,
    'role' | 'reason' | 'exitCode' | 'lastOperation'>) {
    const crashId = randomUUID();
    server.recorder.record({ kind: 'process_crash', crashId, at: Date.now(), role, reason, exitCode,
      launchId: null, appVersion: versions.app, lastOperation });
  }
  function recordStartup(input: Omit<AppStartupStepSignal, 'kind' | 'role' | 'step' | 'errorCode'>) {
    server.recorder.record({ kind: 'startup_step', role: 'main', step: 'server', errorCode: null, ...input });
  }
  function recordDesktopCrash({ processType, reason, exitCode }: {
    processType: string; reason: string; exitCode: number;
  }) {
    recordCrash({ role: processType, reason, exitCode });
    const errorId = reporting.ids.newId();
    keep({ level: 'error',
      message: `[incident] Desktop ${processType} process (${reason}, exit code ${exitCode}) failed
correlationId: ${errorId}`,
      errorId, exitCode,
    });
  }
  function read(): readonly IncidentLogEntry[] | null {
    const memory = buffer.entries() as readonly IncidentLogEntry[];
    try {
      // 2,000 lines, as many as the memory buffer keeps.
      const disk = readLogFileEntries({ filePath }, { maxBytes: 2_000_000 })?.map(incidentRow);
      if (file.isHealthy()) return disk ?? memory;
      if (!disk) return memory.length ? memory : null;
      const persisted = new Set(disk.map(row => row.errorId).filter(Boolean));
      return [...disk, ...memory.filter(row => !persisted.has(row.errorId))].slice(-2_000);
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
  return { reporter, outbound, ingress, withTraceparent, recordRendererFault, recordDesktopCrash, recordCrash, recordStartup, source, status, sqlite, traceReader: localTrace?.timings, clearTrace: localTrace?.clear, traceSignals, recordUsage,
    async close() {
      try { await server.close(); }
      finally { await (sqlite?.dispose() ?? bound.close().finally(() => host.dispose({}))); }
    },
    withApp: <T>(app: AppIncidentScope | undefined, work: () => T) => app ? activeApp.run(app, work) : work(),
  };
}

export type ShellObservability = Awaited<ReturnType<typeof createObservability>>;
