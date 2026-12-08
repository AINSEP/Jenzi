import { createHash } from 'node:crypto';
import { readFile, readdir, stat } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { AgentPluginError } from './errors.ts';
import { readDisplayName, readProviderPlugin, validateAgentPluginManifest } from './manifest.ts';
import type { AgentPluginOrigin, AgentPluginRow, AgentPluginStore, ProviderActivationPort } from './types.ts';
import { jszipArchiveReader } from './zip.ts';

async function walk(root: string, dir = ''): Promise<Record<string, Uint8Array>> {
  const out: Record<string, Uint8Array> = {};
  for (const name of await readdir(join(root, dir))) {
    const rel = dir ? `${dir}/${name}` : name;
    const info = await stat(join(root, rel));
    if (info.isDirectory()) Object.assign(out, await walk(root, rel));
    else out[rel] = new Uint8Array(await readFile(join(root, rel)));
  }
  return out;
}

const unsafe = (path: string) => path.startsWith('/') || path.split('/').includes('..') || path.includes('\\');

async function readZip(bytes: Uint8Array): Promise<Record<string, Uint8Array>> {
  const out: Record<string, Uint8Array> = {};
  for await (const entry of jszipArchiveReader.entries({ archive: bytes })) {
    if (entry.kind === 'directory') continue;
    if (unsafe(entry.entryPath)) throw new AgentPluginError('AGENT_PLUGIN_UNSAFE_ARCHIVE', `The archive entry "${entry.entryPath}" leaves the plugin folder.`);
    if (entry.kind !== 'file') throw new AgentPluginError('AGENT_PLUGIN_UNSAFE_ARCHIVE', `The archive entry "${entry.entryPath}" is a link or special file.`);
    const chunks: Uint8Array[] = [];
    for await (const chunk of entry.openReadStream({})) chunks.push(chunk);
    out[posix.normalize(entry.entryPath)] = Buffer.concat(chunks);
  }
  return out;
}

interface Installed { files: Record<string, Uint8Array>; origin: AgentPluginOrigin; enabled: boolean; digest: string }

function describe(files: Record<string, Uint8Array>) {
  const text = files['plugin.json'];
  const parsed = text ? JSON.parse(Buffer.from(text).toString('utf8')) : undefined;
  const checked = validateAgentPluginManifest(parsed);
  if (!checked.ok) throw new AgentPluginError('AGENT_PLUGIN_INVALID_MANIFEST', checked.errors.join(' '));
  const digest = createHash('sha256');
  for (const path of Object.keys(files).sort()) digest.update(path).update(files[path]!);
  return { manifest: parsed as Record<string, any>, digest: digest.digest('hex') };
}

/** In-memory store: the fast double the contract suite runs first. Same rules as the Jini adapter, no disk store. */
export async function createMemoryAgentPluginStore({ bundled = [] }: { bundled?: { sourceDir: string }[] } = {}): Promise<AgentPluginStore> {
  const installed = new Map<string, Installed>();
  async function add(files: Record<string, Uint8Array>, origin: AgentPluginOrigin, enabled: boolean) {
    const { manifest, digest } = describe(files);
    const id = String(manifest.name);
    if (installed.has(id)) throw new AgentPluginError('AGENT_PLUGIN_ID_CONFLICT', `"${id}" is already installed.`);
    installed.set(id, { files, origin, enabled, digest });
  }
  for (const source of bundled) await add(await walk(source.sourceDir), 'bundled', true);
  return {
    async list() {
      return [...installed].map(([pluginId, item]): AgentPluginRow => {
        const manifest = JSON.parse(Buffer.from(item.files['plugin.json']!).toString('utf8'));
        const link = readProviderPlugin(manifest);
        return { pluginId, displayName: readDisplayName(manifest), version: manifest.version ?? null, description: manifest.description ?? null,
          keywords: manifest.keywords ?? [],
          skills: Object.keys(item.files).filter(path => /^skills\/[^/]+\/SKILL\.md$/.test(path)).map(path => ({ name: path.split('/')[1]! })),
          mcpServerIds: [], enabled: item.enabled, origin: item.origin, archiveDigest: item.digest, files: Object.keys(item.files).sort(),
          ...(link ? { providerPlugin: link } : {}) };
      });
    },
    installFolder: async path => add(await walk(path), 'operator-installed', false),
    installZip: async bytes => add(await readZip(bytes), 'operator-installed', false),
    async setEnabled(pluginId, enabled) {
      const item = installed.get(pluginId);
      if (!item) throw new AgentPluginError('AGENT_PLUGIN_NOT_INSTALLED', `No agent plugin named "${pluginId}" is installed.`);
      item.enabled = enabled;
    },
    async remove(pluginId) { installed.delete(pluginId); },
  };
}

export interface MemoryProviderActivations extends ProviderActivationPort {
  setEnabled(id: string, enabled: boolean): Promise<void>;
}

export function createMemoryProviderActivations(): MemoryProviderActivations {
  const state = new Map<string, boolean>();
  return { isEnabled: async id => state.get(id) ?? false, setEnabled: async (id, enabled) => { state.set(id, enabled); } };
}

