Tracing to SQLite (observability-sqlite-trace): four things the README did not say.

1. Wiring needs a provider host. Build it once over the registry your plugin loader fills on
   install/enable, with one `validate` per contract. `validate` receives the PORT ITSELF, not `{ port }`.
2. `providerHost.initialize(...)` returns a LEASE `{ port, isCurrent, dispose }` (or undefined if the
   provider is unavailable). Use `lease.port`; dispose leases, then the host.
3. `readTraceTimeline` returns `{ traces, run, events, notice? }`. `run` is an ARRAY of run rows
   (one per resume segment), not an object. Unknown ids give an empty timeline plus `notice`.
4. `trace-run.mjs` prints Node's "SQLite is an experimental feature" warning on stderr every run.
   Output is on stdout; set NODE_NO_WARNINGS=1 to silence it.

import { createPluginContributionRegistry, createPluginProviderHost } from '@jini-ai/plugins/host';
const validate = ({ provider }) => (typeof provider === 'object' && provider ? undefined : 'expected a port');
const host = createPluginProviderHost({ contributions: registry /* your loader's */,
  contracts: [{ contract: 'ai_trace', validate }, { contract: 'observability', validate }] });
const ai  = await host.initialize({ contract: 'ai_trace', id: 'sqlite_trace', input }, { factoryOptions });
const obs = await host.initialize({ contract: 'observability', id: 'sqlite_trace', input }, { factoryOptions });
const sink = ai.port, port = obs.port;               // not ai / obs
await ai.dispose({}); await obs.dispose({}); await host.dispose({});
