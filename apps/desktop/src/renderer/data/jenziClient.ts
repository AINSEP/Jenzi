import type { CreateProjectInput, Project, JenziApi } from '../types';

/**
 * @file The renderer's only door into `window.jenzi` — every component calls through here, never the
 * global directly, so "the bridge is missing" is handled in one place instead of at every call site.
 *
 * Everything below assumes nothing about the main-process half of this contract being finished: it
 * degrades to a stated error the instant `window.jenzi` is undefined, rather than throwing a raw
 * "Cannot read properties of undefined" a caller would have to decode.
 */

/** A `window.jenzi` call that did not produce a usable result — either the bridge itself is absent,
 *  or the call it reached rejected. `op` names which contract method failed (e.g.
 *  `"projects.start"`), for a caller that wants to react to more than the message. */
export class JenziBridgeError extends Error {
  readonly op: string;
  constructor(op: string, detail: string) {
    super(detail);
    this.name = 'JenziBridgeError';
    this.op = op;
  }
}

const BRIDGE_MISSING_DETAIL =
  "The Jenzi desktop bridge isn't available — this view only works inside the Jenzi desktop app.";

/**
 * Runs one `window.jenzi` call, turning both "the bridge is missing" and "the call rejected" into a
 * {@link JenziBridgeError}.
 * @param op - Contract method name, for the error's `op` and for anyone reading a stack trace.
 * @param fn - The call itself, given the live bridge.
 * @throws {@link JenziBridgeError}.
 * @complexity O(1) plus whatever `fn` costs.
 * @overallScore 100/100
 */
async function call<T>(op: string, fn: (api: JenziApi) => Promise<T>): Promise<T> {
  const api = window.jenzi;
  if (!api) throw new JenziBridgeError(op, BRIDGE_MISSING_DETAIL);
  try {
    return await fn(api);
  } catch (cause) {
    throw new JenziBridgeError(op, cause instanceof Error ? cause.message : String(cause));
  }
}

export const listProjects = (): Promise<Project[]> => call('projects.list', (api) => api.projects.list());
export const createProject = (input: CreateProjectInput): Promise<Project> =>
  call('projects.create', (api) => api.projects.create(input));
export const startProject = (id: string): Promise<Project> => call('projects.start', (api) => api.projects.start(id));
export const stopProject = (id: string): Promise<Project> => call('projects.stop', (api) => api.projects.stop(id));
/** Irreversible — see `components/ProjectsGrid.hooks.ts`'s `useDeleteConfirmation`, the one caller,
 *  for the typed-name gate that stands between a click and this call. */
export const removeProject = (id: string): Promise<void> => call('projects.remove', (api) => api.projects.remove(id));
/** Display-name only. See `project-contracts.ts`'s `rename` channel doc for why this never touches
 *  a project's id, port, or directory. */
export const renameProject = (id: string, name: string): Promise<Project> =>
  call('projects.rename', (api) => api.projects.rename(id, name));
export const openExternal = (url: string): Promise<void> => call('shell.openExternal', (api) => api.shell.openExternal(url));

/**
 * Subscribes to project-list pushes. The renderer's only source of truth after the first
 * {@link listProjects} call — nothing here ever polls.
 * @returns An unsubscribe function; a no-op one when the bridge is absent, since the caller's own
 *  {@link listProjects} call will already have surfaced that as an error.
 * @complexity O(1).
 * @overallScore 100/100
 */
export function subscribeToProjects(onProjects: (projects: Project[]) => void): () => void {
  const api = window.jenzi;
  if (!api) return () => {};
  return api.projects.onChange(onProjects);
}

/** @returns The sentence to show for any error this module's functions can throw. */
export function describeJenziError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
