import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, constants, lstatSync, mkdirSync, openSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { AiTraceSink } from '@jini-ai/core/contracts/ai-trace';
import type { ObservabilityPort } from '@jini-ai/core/contracts/observability';
import type { PluginSdk } from '@jini-ai/core/contracts/plugin-sdk';
import { pathContains } from '@jini-ai/core/primitives';
import { createPluginContributionCapture, createPluginContributionRegistry, createPluginProviderHost,
  type PluginProviderLease } from '@jini-ai/plugins/host';

type Statement = { sql: string; params?: readonly SQLInputValue[] };

function open({ path }: { path: string }) {
  // SQLite uses the process umask for new files. Keep local dev transcripts private.
  closeSync(openSync(path, constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW, 0o600));
  const db = new DatabaseSync(path, { timeout: 5000 });
  return {
    exec: ({ sql }: Statement) => db.exec(sql),
    run: ({ sql, params = [] }: Statement) => Number(db.prepare(sql).run(...params).changes),
    query: ({ sql, params = [] }: Statement) => db.prepare(sql).all(...params),
    async transaction<T>({ work }: { work: () => T | Promise<T> }) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const result = await work();
        db.exec('COMMIT');
        return result;
      } catch (error) {
        if (db.isTransaction) {
          try { db.exec('ROLLBACK'); }
          catch (rollback) { throw new AggregateError([error, rollback], 'Could not roll back trace migration'); }
        }
        throw error;
      }
    },
    close() { if (db.isOpen) db.close(); },
  };
}

// Never run the plugin's user_version migrations on a profile or an unrelated SQLite file.
export function validateTraceOverride(file: string, dataDir: string) {
  const path = resolve(file);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const target = join(realpathSync(dirname(path)), basename(path));
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const profile = realpathSync(dataDir);
  if (isAbsolute(relative(profile, target)) || pathContains({ root: profile, target }, { separator: sep, caseSensitive: process.platform !== 'win32' })) {
    throw new Error('Choose a trace file outside the Jenzi profile');
  }
  const stat = lstatSync(target, { throwIfNoEntry: false });
  if (stat && (!stat.isFile() || stat.nlink !== 1)) throw new Error('Expected a separate trace file');
  if (stat?.size) {
    const db = new DatabaseSync(target, { readOnly: true });
    try { db.prepare('SELECT trace_id, scenario FROM runs LIMIT 0').all(); }
    finally { db.close(); }
  }
  return target;
}

function revision() {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA;
  try { return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: import.meta.dirname, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
  catch { return 'unknown'; }
}

async function traceHost(onFailure: (error: unknown) => void) {
  const load = createRequire(import.meta.url);
  const path = load.resolve('@jini-ai/provider-plugins/observability-sqlite-trace');
  const manifest = JSON.parse(readFileSync(path, 'utf8'));
  const entry = join(dirname(path), 'server/index.mjs');
  const digest = createHash('sha256').update(readFileSync(entry)).digest('hex');
  if (manifest.integrity['server/index.mjs'] !== 'sha256-' + digest) {
    throw new Error('SQLite trace plugin entry does not match its manifest digest');
  }
  const capture = createPluginContributionCapture({ manifest });
  // This headless plugin only registers providers. It never receives a site SDK.
  const sdk = { providers: capture.providers };
  await load(entry).default.definition.setup(sdk);
  const contributions = createPluginContributionRegistry({});
  contributions.replace({ contributions: capture.seal({ sdk: sdk as PluginSdk }) });
  return createPluginProviderHost({ contributions, contracts: [
    { contract: 'ai_trace', validate: ({ provider }) =>
      typeof (provider as AiTraceSink | null)?.record === 'function' ? undefined : 'Expected an AI trace sink' },
    { contract: 'observability', validate: ({ provider }) =>
      typeof (provider as ObservabilityPort | null)?.trackOperation === 'function'
      && typeof (provider as ObservabilityPort).reportError === 'function' ? undefined : 'Expected an observability port' },
  ] }, { onError: ({ error }) => onFailure(error) });
}

export async function startSqliteTrace(file: string, dataDir: string, onFailure: (error: unknown) => void) {
  const path = validateTraceOverride(file, dataDir);
  const input = { path, app: 'jenzi', scenario: process.env.JENZI_TRACE_SCENARIO || 'dev', commit: revision() };
  const exactSecrets = Object.entries(process.env).flatMap(([key, value]) =>
    value && /(?:_KEY|_TOKEN|_SECRET|_PASSWORD)$/i.test(key) ? [value] : []);
  const factoryOptions = { open, exactSecrets, onFailure: ({ error }: { error: unknown }) => onFailure(error) };
  const host = await traceHost(onFailure);
  const leases: PluginProviderLease[] = [];
  async function initialize(contract: string) {
    const lease = await host.initialize({ contract, id: 'sqlite_trace', input }, { factoryOptions });
    if (!lease) throw new Error('SQLite trace provider unavailable for ' + contract);
    leases.push(lease);
    return lease.port;
  }
  async function dispose() {
    for (const lease of leases) await lease.dispose({}).catch(onFailure);
    await host.dispose({}).catch(onFailure);
  }
  try {
    const sink = await initialize('ai_trace') as AiTraceSink;
    const port = await initialize('observability') as ObservabilityPort;
    return { ai: { sink, exactSecrets, onFailure }, port, dispose };
  } catch (error) {
    await dispose();
    throw error;
  }
}
