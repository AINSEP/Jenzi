import { backup, DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ErrorReporter } from '@jini-ai/core/errors/reporter';
import { ToolInputError } from '@jini-ai/core';
import { jsonResponse } from '@jini-ai/core/contracts/server';
import type { SqliteOpener } from '@jini-ai/core/contracts/storage';
import { createNodeDispatcher, sendWebResponse } from '@jini-ai/http-kit/node-bridge';
import { createMemoryCounterStore, createRateLimiter } from '@jini-ai/http-kit/rate-limit';
import { createConfirmationStore } from '@jini-ai/ui/mcp-ui/surfaces';
import { appIdPattern, type AppSummary } from '../../../src/shared/contracts.ts';
import { routeHost } from '../../daemon-http.ts';
import type { OwnerEntriesAccess } from '../../../../../features/app-backend/src/server/tools.ts';
type Stores = ReturnType<typeof import('../../../../../features/app-backend/src/server/index.ts').createAppStores>;

// Bind the same Node/Electron driver used by chat-history.ts to Tovu's injected Jini opener.
const openSqlite: SqliteOpener = (name, { readonly }) => {
  const database = new DatabaseSync(name, { readOnly: readonly ?? false });
  try {
    if (!readonly) database.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
  } catch (error) {
    database.close();
    throw error;
  }
  return {
    name, memory: false,
    get inTransaction() { return database.isTransaction; },
    exec: statement => database.exec(statement),
    pragma: statement => database.exec('PRAGMA ' + statement),
    backup: destination => backup(database, destination),
    close: () => database.close(),
    prepare(sql) {
      const statement = database.prepare(sql);
      const bind = (values: unknown[]) => (Array.isArray(values[0]) ? values[0] : values) as SQLInputValue[];
      return {
        reader: statement.columns().length > 0,
        all: (...values) => statement.all(...bind(values)),
        run: (...values) => statement.run(...bind(values)),
        iterate: (...values) => statement.iterate(...bind(values)),
      };
    },
  };
};

/** Plain apps need neither a backend module load nor a storage directory at shell startup. */
export function bindAppBackend(dataDir: string, origin: string, reporter: ErrorReporter) {
  let stores: Promise<Stores> | undefined;
  const service = () => stores ??= import('../../../../../features/app-backend/src/server/index.ts')
    .then(({ createAppStores }) => createAppStores(dataDir, openSqlite));
  const expected = new URL(origin);
  const host = routeHost(() => Number(expected.port), reporter);
  const limiter = createRateLimiter({ profile: { max: 10, windowSeconds: 60, burst: 0 }, clock: { nowMs: Date.now }, store: createMemoryCounterStore({}) });
  const approvals = createConfirmationStore();
  return {
    status: async (id: string) => (await service()).status(id),
    available: async (id: string) => (await service()).available(id),
    enable: async (id: string) => (await service()).enable(id),
    stop: async (id: string) => (await service()).stop(id),
    ownerEntries(id: string, cookie: string): OwnerEntriesAccess {
      const request = new Request(origin, { headers: { cookie } });
      return async run => {
        const result = await (await service()).use(id, async ({ kernel, outbox }) => {
          const [{ ownerRoutes }, { bindEntries }] = await Promise.all([
            import('../../../../../features/app-backend/src/server/auth.ts'),
            import('../../../../../features/app-backend/src/server/entries.ts'),
          ]);
          const { currentOwner } = ownerRoutes({ workspaceId: id, kernel, host, limiter, clientAddress: 'local', writeHeader: () => {} });
          const owner = await currentOwner(request);
          if (!owner || owner.kind !== 'user') throw new ToolInputError({ message: 'Sign in to this app’s local Admin as owner.' });
          const { deps, seed } = bindEntries({ workspaceId: id, kernel, outbox, ownerId: () => owner.id });
          await seed();
          return { value: await run(owner.id, deps) };
        });
        if (!result) throw new ToolInputError({ message: 'Start this app’s local data before using its entry tools.' });
        return result.value;
      };
    },
    matches: (path: string) => path.startsWith('/api/app-backend/'),
    async handle(incoming: IncomingMessage, out: ServerResponse, readApp: (id: string) => Promise<AppSummary>) {
      out.setHeader('Cache-Control', 'no-store');
      const answer = (status: number, error: string) => sendWebResponse({ res: out, response: jsonResponse({ status, body: { error } }) });
      const { headers } = incoming;
      if (headers.host !== expected.host || headers['sec-fetch-site'] !== 'same-origin' || headers.authorization !== undefined ||
          (headers.origin !== undefined && headers.origin !== origin) || (incoming.method !== 'GET' && headers.origin !== origin)) {
        return answer(403, 'App Admin requires the trusted local Jenzi shell.');
      }
      const parsed = /^\/api\/app-backend\/([^/]+)\/admin\/(status|setup|login|logout|me|content-types|entries(?:\/[0-9a-f-]{36}(?:\/lifecycle)?)?)$/.exec((incoming.url ?? '').split('?', 1)[0]!);
      const id = parsed?.[1];
      if (!id || !appIdPattern.test(id)) return answer(404, 'App Admin not found.');
      try {
        const app = await readApp(id).catch(error => { if (error?.code === 'ENOENT') return undefined; throw error; });
        if (app?.id !== id || app.platform !== 'react') return answer(404, 'App Admin not found.');
        const result = await (await service()).use(id, async ({ kernel, outbox }) => {
          const { ownerRoutes } = await import('../../../../../features/app-backend/src/server/auth.ts');
          const dispatcher = createNodeDispatcher({}, { reporter });
          const owner = ownerRoutes({ workspaceId: id, kernel, host, limiter,
            clientAddress: incoming.socket.remoteAddress ?? 'local', writeHeader: (name, value) => { out.setHeader(name, value); } });
          let routes = owner.routes;
          if (parsed?.[2] === 'content-types' || parsed?.[2]?.startsWith('entries')) {
            const { entryRoutes } = await import('../../../../../features/app-backend/src/server/entries.ts');
            routes = entryRoutes({ workspaceId: id, kernel, outbox, host, currentOwner: owner.currentOwner, approvals });
          }
          for (const route of routes) dispatcher.server.route(route);
          await dispatcher.handle({ incoming, out }, { origin });
          return true;
        });
        if (!result) await answer(409, 'Start this app’s local data before opening Admin.');
      } catch (error) {
        reporter.record({ error, step: 'Handle private app Admin', operation: 'jenzi.app-backend' });
        if (out.headersSent) out.destroy();
        else await answer(500, 'App Admin could not finish the request.');
      }
    },
    async close() {
      // If module loading failed there is no connection to release. The caller already saw that failure.
      const opened = await stores?.catch(() => undefined);
      await opened?.close();
    },
  };
}
