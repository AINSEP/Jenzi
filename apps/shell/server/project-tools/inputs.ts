import { ToolInputNormalizationError } from '@jini-ai/core';
import { appPlatforms, type AppPlatform, type Files } from '../../src/shared/contracts.ts';
import { isSourcePath, maxSourceBytes } from '../projects.ts';
import { agentWriteBatchError } from '../write-batch.ts';

export class BadRequest extends Error {}

export function object(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new BadRequest('Expected an object.');
  return value as Record<string, unknown>;
}

export function string(value: unknown, max: number): string {
  if (typeof value !== 'string' || value.length > max) throw new BadRequest('Invalid text value.');
  return value;
}

// Raising storage capacity must not enlarge a single deletion approval.
export const maxDeleteFiles = 48;

export function fileEntries(value: unknown): unknown[] {
  return Array.isArray(value) ? value : Object.entries(object(value)).map(([path, content]) => ({ path, content }));
}

// Report how to split a call before the gateway can replace that advice with a generic schema error.
export function normalizeWriteBatch({ input }: { input: Readonly<Record<string, unknown>> }) {
  if (input.files && typeof input.files === 'object') {
    const oversized = agentWriteBatchError(fileEntries(input.files));
    if (oversized) throw new ToolInputNormalizationError({ message: oversized });
  }
  return { input, notes: [] };
}

/** Validate the whole batch before the project can build or save any file. */
export function sourceFiles(files: unknown[], editorSave = false): Files {
  if (!files.length) throw new BadRequest('Provide a non-empty batch of project files.');
  // Only the editor constructs a single entry itself and uses the per-file byte limit below.
  const oversized = editorSave ? undefined : agentWriteBatchError(files);
  if (oversized) throw new BadRequest(oversized);
  const paths = new Set<string>();
  return Object.fromEntries(files.map((entry) => {
    const { path, content, ...extra } = object(entry);
    if (Object.keys(extra).length || typeof path !== 'string') throw new BadRequest('Each file must have a string path and content.');
    if (!isSourcePath(path)) throw new BadRequest(`Unsupported source path: ${path}`);
    if (paths.has(path)) throw new BadRequest(`Send each path only once: ${path}`);
    paths.add(path);
    if (typeof content !== 'string' || Buffer.byteLength(content) > maxSourceBytes) {
      throw new BadRequest(`Each source file can contain up to ${maxSourceBytes} bytes.`);
    }
    return [path, content];
  }));
}

export function revision(value: unknown) {
  const { generation, revisionId } = object(value);
  if (typeof generation !== 'number' || !Number.isSafeInteger(generation) || generation < 0) throw new BadRequest('Invalid revision.');
  return { generation, revisionId: string(revisionId, 100) };
}

export function platform(value: unknown): AppPlatform | undefined {
  if (value === undefined) return undefined;
  if (typeof value === 'string' && Object.hasOwn(appPlatforms, value)) return value as AppPlatform;
  throw new BadRequest('Choose React, Vue, React Native (Expo), or Web + Expo.');
}

export function deletionPaths(value: unknown) {
  if (!Array.isArray(value) || !value.length || value.length > maxDeleteFiles
    || value.some(path => typeof path !== 'string' || !isSourcePath(path)) || new Set(value).size !== value.length) {
    throw new ToolInputNormalizationError({ message: 'Provide distinct editable source paths to delete.' });
  }
  return value as string[];
}
