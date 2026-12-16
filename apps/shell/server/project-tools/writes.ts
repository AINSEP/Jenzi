import { newPhoneStarter, type bindAppDirectory } from '../composition/slices/apps.ts';
import type { createProjects } from '../projects.ts';
import { offlineTodoFiles } from '../starter.ts';
import { BadRequest, fileEntries, platform, revision, sourceFiles, string } from './inputs.ts';

export function createWorkspaceWrites({ apps, projects, onChanged }: {
  apps: ReturnType<typeof bindAppDirectory>;
  projects: ReturnType<typeof createProjects>;
  onChanged: (id: string) => void;
}) {
  async function save(input: Record<string, unknown>, signal: AbortSignal, editorSave = false, turnId?: string) {
    const id = string(input.id, 36);
    const patch = editorSave ? sourceFiles([{ path: input.path, content: input.content }], true)
      : sourceFiles(fileEntries(input.files));
    const workspace = await projects.update({
      id, expectedRevision: revision(input.revision), patch,
      requestedPlatform: editorSave ? undefined : platform(input.platform), signal, editorSave, turnId,
    });
    if (editorSave && workspace.changes.length) onChanged(id);
    return workspace;
  }

  async function applyStarter(id: string, signal: AbortSignal, turnId?: string) {
    const current = await projects.readSource(id, signal);
    if (current.platform !== 'react') throw new BadRequest('The offline todo starter requires a React project.');
    if (Object.keys(current.files).length) throw new BadRequest('The offline starter requires an empty project.');
    return save({ id, revision: current.revision, files: offlineTodoFiles() }, signal, false, turnId);
  }

  function createApp(input: Record<string, unknown>, phoneStarter = false) {
    const name = string(input.name, 80).trim();
    if (!name) throw new BadRequest('Enter an app name.');
    const target = platform(input.platform) ?? 'react';
    return apps.create(name, target, target === 'expo' && phoneStarter ? newPhoneStarter() : undefined);
  }

  return { save, applyStarter, createApp };
}

export type WorkspaceWrites = ReturnType<typeof createWorkspaceWrites>;
