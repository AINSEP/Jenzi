import { AGENT_PLUGINS_SCHEMA_URL, validatePluginManifest } from '@jini-ai/agent-plugins';
import { isAgentPluginName } from '@jini-ai/agent-plugins/lifecycle';
import { readProviderPluginLink } from '@jini-ai/agent-plugins/lifecycle/host-tools';

export const agentPluginSchemaUrl = AGENT_PLUGINS_SCHEMA_URL;
const knownTopLevel = new Set(['$schema', 'name', 'version', 'description', 'keywords', 'author', 'license', 'homepage', 'repository',
  'skills', 'mcpServers', 'extensions']);

export type ManifestResult = { ok: true; warnings: string[] } | { ok: false; errors: string[] };

/** Agent Plugins Specification 1.0.0: `$schema` and a grammar-valid `name` are required; unknown top-level fields only warn. */
export function validateAgentPluginManifest(value: unknown): ManifestResult {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return { ok: false, errors: ['plugin.json must be a JSON object.'] };
  const manifest = value as Record<string, unknown>;
  if (manifest.$schema !== agentPluginSchemaUrl) return { ok: false, errors: [`plugin.json needs "$schema": "${agentPluginSchemaUrl}".`] };
  if (!isAgentPluginName({ value: manifest.name })) {
    return { ok: false, errors: ['plugin.json "name" must be 1-64 lowercase letters or digits, separated by single "-" or ".".'] };
  }
  if (!validatePluginManifest({ value })) return { ok: false, errors: ['plugin.json has an invalid manifest field.'] };
  return { ok: true, warnings: Object.keys(manifest).filter(key => !knownTopLevel.has(key)).map(key => `Unknown top-level field "${key}" is ignored.`) };
}

/** The regular plugin this agent plugin is the assistant face of: `extensions.jini.providerPlugin`. */
export function readProviderPlugin(manifest: unknown): string | undefined {
  return readProviderPluginLink({ manifest });
}

export function readDisplayName(manifest: { name?: unknown; extensions?: { jini?: { displayName?: unknown } } }): string {
  const named = manifest.extensions?.jini?.displayName;
  if (typeof named === 'string' && named.trim()) return named.trim();
  return String(manifest.name ?? '').split(/[-.]/).filter(Boolean).map(part => part[0]!.toUpperCase() + part.slice(1)).join(' ');
}
