import type { ToolRegistration } from '@jini-ai/core';
import { findCapabilityInputError, type CapabilityDef, type CapabilityInputSchema } from '@jini-ai/core/contracts/capabilities';
import { appPlatforms, type AppPlatform, type Files, type WorkspaceSnapshot } from '../src/shared/contracts.ts';
import { createExpoPreview } from './expo-preview.ts';
import { createProjects, isSourcePath, maxProjectFiles, maxSourceBytes } from './projects.ts';
import { offlineTodoFiles } from './starter.ts';

export class BadRequest extends Error {}

export function object(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new BadRequest('Expected an object.');
  return value as Record<string, unknown>;
}

export function string(value: unknown, max: number): string {
  if (typeof value !== 'string' || value.length > max) throw new BadRequest('Invalid text value.');
  return value;
}

const platformInput = { type: 'string', enum: Object.keys(appPlatforms) } as const;
const capabilities = {
  'apps.create': { description: 'Create an empty Jenzi project. Set platform to expo for React Native; the default is react.', risk: 'write', properties: { name: { type: 'string' }, platform: platformInput }, required: ['name'] },
  'workspace.read': { description: 'List the current project files. Pass a path to read that file.', risk: 'read', properties: { path: { type: 'string' } } },
  'workspace.write_files': { description: 'Save full src/ files as one revision. In an empty workspace, platform selects react or expo. React needs src/main.jsx. Expo needs a default component in src/App.tsx and logic in src/hooks.ts. The build must pass before saving.', risk: 'write', properties: { files: { type: 'object', additionalProperties: { type: 'string' } }, platform: platformInput }, required: ['files'] },
  'workspace.build': { description: 'Compile the current project and return the build result.', risk: 'read', properties: {} },
  'workspace.refresh_preview': { description: 'Rebuild Preview from the current files.', risk: 'read', properties: {} },
} satisfies Record<string, { description: string; risk: CapabilityDef['risk'] } & Omit<CapabilityInputSchema, 'type'>>;

type ProjectTool = keyof typeof capabilities;

export function engineToolCatalog(workspace: boolean) {
  return (Object.keys(capabilities) as ProjectTool[])
    .filter((tool) => workspace ? tool.startsWith('workspace.') : tool === 'apps.create')
    .map((tool) => {
      const { description, risk, ...schema } = capabilities[tool];
      const capability: CapabilityDef = { id: tool.replace('.', '_'), description, risk, surface: 'server',
        inputSchema: { type: 'object', additionalProperties: false, ...schema } };
      return { tool, capability };
    });
}

export type WorkspaceScope = { id: string; snapshot: WorkspaceSnapshot; updated?: WorkspaceSnapshot };
export type AgentToolScope = { workspace?: WorkspaceScope; busy: boolean };

function sourceFiles(value: unknown): Files {
  const files = Object.entries(object(value));
  if (!files.length || files.length > maxProjectFiles) throw new BadRequest('Provide a non-empty batch of project files.');
  return Object.fromEntries(files.map(([path, content]) => {
    if (!isSourcePath(path)) throw new BadRequest(`Unsupported source path: ${path}`);
    if (typeof content !== 'string' || Buffer.byteLength(content) > maxSourceBytes) {
      throw new BadRequest(`Each source file can contain up to ${maxSourceBytes} bytes.`);
    }
    return [path, content];
  }));
}

function revision(value: unknown) {
  const { generation, revisionId } = object(value);
  if (typeof generation !== 'number' || !Number.isSafeInteger(generation) || generation < 0) throw new BadRequest('Invalid revision.');
  return { generation, revisionId: string(revisionId, 100) };
}

function platform(value: unknown): AppPlatform | undefined {
  if (value === undefined || value === 'react' || value === 'expo') return value;
  throw new BadRequest('Choose React or React Native (Expo).');
}

/** The same project action entry point handles the shell and the scoped CLI tool server. */
export function createProjectTools(dataDir: string, shellOrigin: string) {
  const expo = createExpoPreview(dataDir, shellOrigin);
  const projects = createProjects(dataDir, expo);

  async function dispatch(tool: unknown, input: Record<string, unknown>, signal: AbortSignal) {
    signal.throwIfAborted();
    switch (tool) {
      case 'apps.list': return projects.list();
      case 'apps.create': {
        const name = string(input.name, 80).trim();
        if (!name) throw new BadRequest('Enter an app name.');
        return projects.create(name, platform(input.platform) ?? 'react');
      }
      case 'workspace.read': return projects.read(string(input.id, 36), { signal });
      case 'workspace.build':
      case 'workspace.refresh_preview': return projects.read(string(input.id, 36), { requireBuild: true, signal });
      case 'workspace.write_files': return projects.update({
        id: string(input.id, 36), expectedRevision: revision(input.revision), patch: sourceFiles(input.files),
        requestedPlatform: platform(input.platform), signal,
      });
      case 'workspace.offline_todo': {
        const id = string(input.id, 36);
        const current = await projects.read(id, { signal });
        if (current.platform === 'expo') throw new BadRequest('The offline todo starter requires a React project.');
        if (Object.keys(current.files).length) throw new BadRequest('The offline starter requires an empty project.');
        return dispatch('workspace.write_files', { id, revision: current.revision, files: offlineTodoFiles() }, signal);
      }
      default: throw new BadRequest('Unknown tool.');
    }
  }

  async function callFromAgent(tool: unknown, args: Record<string, unknown>, scope: AgentToolScope, signal: AbortSignal) {
    const workspace = scope.workspace;
    const entry = engineToolCatalog(Boolean(workspace)).find((entry) => entry.tool === tool);
    if (!entry) throw new BadRequest('Tool unavailable in this chat.');
    const error = findCapabilityInputError({ capability: entry.capability, input: args });
    if (error) throw new BadRequest(error);
    if (!workspace) return dispatch(tool, args, signal);
    if (scope.busy) throw new BadRequest('Wait for the previous workspace tool to finish. Write related files in one batch.');
    scope.busy = true;
    try {
      const output = await dispatch(tool, { ...args, id: workspace.id, revision: workspace.snapshot.revision }, signal) as WorkspaceSnapshot;
      workspace.snapshot = output;
      if (tool !== 'workspace.read') {
        // Retain the latest edit across subsequent build, refresh and read calls.
        workspace.updated = { ...output, changes: output.changes.length ? output.changes : workspace.updated?.changes ?? [] };
      }
      const path = args.path;
      if (typeof path === 'string') {
        if (!Object.hasOwn(output.files, path)) throw new BadRequest('File not found in this project.');
        return { path, content: output.files[path] };
      }
      return { platform: output.platform, files: Object.keys(output.files), built: Boolean(output.preview || output.expoPreviewUrl),
        changed: output.changes.map(({ path }) => path) };
    } finally {
      scope.busy = false;
    }
  }

  function registrations(scopeOf: (input: { runId: string }) => AgentToolScope | null, principalId: string): ToolRegistration[] {
    return [...engineToolCatalog(false), ...engineToolCatalog(true)].map(({ tool, capability }) => {
      const scoped = (runId: string) => {
        const scope = scopeOf({ runId });
        return scope && Boolean(scope.workspace) === tool.startsWith('workspace.') ? scope : null;
      };
      return {
        descriptor: { id: tool, description: capability.description, inputSchema: capability.inputSchema,
          readOnly: capability.risk === 'read', timeoutMs: tool.startsWith('workspace.') ? 150_000 : 30_000 },
        policy: { authorize: ({ principal, run }) => principal.id === principalId && scoped(run.id) ? 'allow' : 'deny' },
        handler: async ({ run, input, signal }) => {
          const scope = scoped(run.id);
          if (!scope) throw new BadRequest('Tool unavailable in this chat.');
          return callFromAgent(tool, object(input), scope, signal);
        },
      };
    });
  }

  return { dispatch, registrations, read: projects.read, root: projects.root, close: expo.close };
}
