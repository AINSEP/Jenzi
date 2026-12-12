Headless sqlite_trace without a site (dev/test only). No app has shipped this yet; this is the
shape the Mac live test ran (capture -> registry -> provider host). The live test imported the
plugin source rather than the packaged server/index.mjs, so steps 1-3 below are not exercised yet.
All imports exist in published @jini-ai/plugins 0.7.12 (`@jini-ai/plugins/host`).

import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createPluginContributionCapture, createPluginContributionRegistry, createPluginProviderHost } from '@jini-ai/plugins/host';

// 1. Find the packaged plugin (the export resolves to its manifest).
const manifestPath = createRequire(import.meta.url).resolve('@jini-ai/provider-plugins/observability-sqlite-trace');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const entry = path.join(path.dirname(manifestPath), 'server', 'index.mjs');
// 2. Keep integrity: refuse bytes that do not match the manifest digest, before importing.
const bytes = readFileSync(entry);
if (`sha256-${createHash('sha256').update(bytes).digest('hex')}` !== manifest.integrity['server/index.mjs'])
  throw new Error('observability-sqlite-trace: server/index.mjs does not match its manifest digest');
// 3. Import and let the plugin register its providers.
const plugin = (await import(pathToFileURL(entry).href)).default;
const capture = createPluginContributionCapture({ manifest });
plugin.definition.setup({ providers: capture.providers });
const registry = createPluginContributionRegistry({});
registry.replace({ contributions: capture.seal({ sdk: {} }) });
// 4. From here it is app-note.md: provider host, two leases, lease.port, dispose leases then host.
const validate = ({ provider }) => (typeof provider === 'object' && provider ? undefined : 'expected a port');
const host = createPluginProviderHost({ contributions: registry,
  contracts: [{ contract: 'ai_trace', validate }, { contract: 'observability', validate }] });
// factoryOptions: { open /* node:sqlite adapter from the README */, exactSecrets: [], onFailure }
