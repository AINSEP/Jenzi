import { stat } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import type { NativeFolderPicker } from '@jini-ai/cms/fs-files/native-folder-picker';
import { BadRequest, string } from '../../project-tools/index.ts';

export class FolderPickerBusy extends Error {}

function hasControlCharacter(value: string) {
  for (const char of value) {
    const code = char.charCodeAt(0);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

export async function validateFolder(value: unknown) {
  const path = string(value, 4096);
  if (!isAbsolute(path) || hasControlCharacter(path) || !(await stat(path).catch(() => null))?.isDirectory()) {
    throw new BadRequest('Choose an existing folder on this computer.');
  }
  return path;
}

export async function attachedFolders(value: unknown) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 16) throw new BadRequest('Choose up to 16 folders.');
  return [...new Set(await Promise.all(value.map(validateFolder)))];
}

export function bindFolders(picker: NativeFolderPicker) {
  let picking = false;
  return async (tool: string, input: Record<string, unknown>) => {
    if (tool === 'folders.validate') return { path: await validateFolder(input.path) };
    if (tool !== 'folders.probe' && tool !== 'folders.pick') throw new BadRequest('Unknown folder action.');
    if (tool === 'folders.probe') return { available: picker.available };
    if (!picker.available) throw new BadRequest('There is no native folder chooser on this computer.');
    if (picking) throw new FolderPickerBusy('A folder dialog is already open.');
    picking = true;
    try {
      const path = await picker.pick();
      return { path: path === null ? null : await validateFolder(path) };
    } finally { picking = false; }
  };
}
