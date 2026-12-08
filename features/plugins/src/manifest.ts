/**
 * @file `jenzi.plugin.json`: id, name, version and `surfaces`. A surface IS Jini's admin-surface
 * descriptor (entry html, files, declared actions), so Jini's own parser decides what is valid.
 * Jini has no HTML-plugin manifest for a local desktop host (its `jini.plugin.json` is server-side),
 * so this thin envelope is the only manifest Jenzi writes.
 */
import { parseAdminSurfacesFile, type AdminSurfaceDescriptor } from '@jini-ai/agent-plugins/admin-surfaces';
import { z } from 'zod';
import { PluginError } from './errors.ts';
import type { PluginPackage } from './types.ts';

export const MANIFEST_FILENAME = 'jenzi.plugin.json';
export const PLUGIN_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const AGENT_PLUGIN_ID = /^[a-z0-9][a-z0-9._-]{0,99}$/;

export const pluginIdSchema = z.string().max(64).regex(PLUGIN_ID_PATTERN);

const manifestSchema = z.object({
  schemaVersion: z.literal(1),
  id: pluginIdSchema,
  name: z.string().min(1).max(100),
  version: z.string().regex(/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/),
  description: z.string().max(300).optional(),
  agentPlugin: z.string().regex(AGENT_PLUGIN_ID).optional(),
  surfaces: z.array(z.unknown()).min(1).max(16),
}).strict();

export interface ParsedManifest {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly description?: string;
  readonly agentPlugin?: string;
  readonly surfaces: readonly AdminSurfaceDescriptor[];
}

/** Parses and validates a manifest. @throws PluginError('invalid-manifest'). @complexity O(size), input capped by Jini at 64 KiB. */
export function parseManifest(raw: string): ParsedManifest {
  let json: unknown;
  try { json = JSON.parse(raw); } catch { throw new PluginError('invalid-manifest', `${MANIFEST_FILENAME} is not valid JSON.`); }
  const checked = manifestSchema.safeParse(json);
  if (!checked.success) throw new PluginError('invalid-manifest', `${MANIFEST_FILENAME}: ${checked.error.issues[0]?.path.join('.') || 'manifest'} is not valid.`);
  const parsed = parseAdminSurfacesFile({ raw: JSON.stringify({ schemaVersion: 1, surfaces: checked.data.surfaces }) });
  if (!parsed.ok) throw new PluginError('invalid-manifest', `${MANIFEST_FILENAME}: ${parsed.reason}.`);
  if (parsed.descriptors.some((surface) => surface.handlerModule !== undefined)) {
    throw new PluginError('invalid-manifest', 'A plugin cannot ship a server-side handler module.');
  }
  const { id, name, version, description, agentPlugin } = checked.data;
  return { id, name, version, surfaces: parsed.descriptors, ...(description === undefined ? {} : { description }), ...(agentPlugin === undefined ? {} : { agentPlugin }) };
}

/** True for a plain relative POSIX path: no leading slash, backslash, empty or dot segments. */
export function isContainedPath(path: string): boolean {
  return path.length > 0 && path.length <= 200 && !path.includes('\\') && path.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}

/** Every file a manifest says the host may serve. */
export function declaredFiles(manifest: ParsedManifest): readonly string[] {
  return [...new Set(manifest.surfaces.flatMap((surface) => [surface.entry, ...surface.files]))];
}

/**
 * Validates a whole package: manifest, file names, and that every declared file exists.
 * Returns only the declared files (anything else in the bundle is dropped, never stored).
 * @throws PluginError with `invalid-manifest`, `path-escape` or `missing-file`.
 */
export function validatePackage(pkg: PluginPackage): { readonly manifest: ParsedManifest; readonly files: Readonly<Record<string, string>> } {
  for (const name of Object.keys(pkg.files)) {
    if (!isContainedPath(name)) throw new PluginError('path-escape', 'A plugin file path leaves the plugin folder.');
  }
  const manifest = parseManifest(pkg.manifestRaw);
  const files: Record<string, string> = {};
  for (const path of declaredFiles(manifest)) {
    const body = pkg.files[path];
    if (body === undefined) throw new PluginError('missing-file', `Declared file '${path}' is missing.`);
    files[path] = body;
  }
  return { manifest, files };
}
