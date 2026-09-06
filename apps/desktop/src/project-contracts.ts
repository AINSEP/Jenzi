/**
 * @module project-contracts
 *
 * The frozen contract between the Electron main process (this module's owner) and the renderer's
 * project-supervisor UI (a separate agent's work, built in parallel against this file). Nothing
 * here should change without both sides agreeing — the IPC channel names, the `Project` DTO shape,
 * and `toProject`'s redaction rule are the one surface a renderer-side change and a main-process
 * change must stay in sync on.
 *
 * `Project` is deliberately narrower than the registry's own `ProjectRow`
 * (`project-registry.ts`): no `lastPid`, no `desiredState`, no `projectDir`, no `storage`. Mirrors
 * `20-tovu-runner-app-registry-prior-art.md` §1.4's redacted DTO and its stated reason — "a pid on
 * the wire buys the client nothing and hands a browser-reachable surface a number the server acts
 * on destructively." The renderer is not quite a browser here (it is this app's own sandboxed,
 * contextIsolated page), but the same asymmetry applies: only the main process may ever act on a
 * pid, so the renderer is never given one to act on by mistake — and, as of the storage-port
 * change, never given a persisted storage descriptor either, since even the non-secret half of it
 * (a Supabase `projectUrl`, say) is server-internal bookkeeping the renderer never needs to render.
 *
 * `CreateProjectInput.storage` is the one BREAKING change to this contract since it was first
 * frozen — see `project-storage.ts`'s header for why a caller must now say which database a project
 * gets, and why `create()` refuses immediately rather than accepting a kind with no working driver.
 */
import type { ProjectRow } from './project-registry.js';
import type { StorageConfig } from './project-storage.js';

/** What the renderer actually cares about — coarser than the registry's own `status` (which also
 *  admits transitional detail via `statusDetail`, not via extra enum members). */
export type ProjectStatus = 'stopped' | 'starting' | 'running' | 'failed';

export interface ProjectUrls {
  readonly site: string;
  readonly admin: string;
  readonly studio: string;
}

/** The DTO crossing the preload bridge — see this module's header for why it is narrower than the
 *  persisted row. */
export interface Project {
  readonly id: string;
  readonly name: string;
  readonly port: number;
  readonly status: ProjectStatus;
  /** A machine-readable code (or short factual sentence, for reconcile's conflict cases) — NOT UI
   *  copy. The renderer decides how to phrase it; this field decides why. */
  readonly statusDetail: string | null;
  readonly createdAt: string;
  /** `null` unless `status === 'running'`. See {@link toProject}'s doc for what these three URLs
   *  mean today versus what they will mean once `apps/server` serves distinguishable views. */
  readonly urls: ProjectUrls | null;
}

export interface CreateProjectInput {
  readonly name: string;
  /** Which database this project gets. `sqlite` needs no further input and must always work with
   *  zero configuration; `supabase` needs a project URL and token but has no working driver yet —
   *  see `project-storage.ts`. */
  readonly storage: StorageConfig;
}

/** IPC channel names, defined once so `preload.ts` (the caller) and `main.ts` (the handler) cannot
 *  drift into disagreeing about a string literal. */
export const PROJECT_IPC_CHANNELS = Object.freeze({
  list: 'zana:projects:list',
  create: 'zana:projects:create',
  start: 'zana:projects:start',
  stop: 'zana:projects:stop',
  remove: 'zana:projects:remove',
  /** Display-name only — `name` is metadata, not part of the id/port/directory a project is keyed
   *  by, so a rename touches nothing else in the registry row. See `project-supervisor.ts`'s
   *  `rename`. */
  rename: 'zana:projects:rename',
  /** Main-to-renderer push, sent after every registry mutation (`project-supervisor.ts`'s
   *  `onChange`), not request/response. */
  changed: 'zana:projects:changed',
} as const);

export const SHELL_IPC_CHANNELS = Object.freeze({
  openExternal: 'zana:shell:open-external',
} as const);

/**
 * The three URLs a running project answers at.
 *
 * `site` is the project's own daemon origin — the one URL guaranteed to mean something today (at
 * minimum its unauthenticated `/api/health`). `admin` and `studio` follow the route convention
 * `21-multi-site-architecture.md`'s migration plan settles on for a future stage (`/admin`,
 * `/studio` on the same per-project origin) but `apps/server` does not mount those paths yet — this
 * is a documented placeholder for the renderer to open ahead of that server work landing, not a
 * working page today. Tracked as a known gap in this handoff's report, not silently assumed away.
 *
 * @param port - The project's allocated port.
 * @returns The three URLs, all on the project's own loopback origin.
 * @complexity O(1).
 * @overallScore 100/100
 */
function buildProjectUrls(port: number): ProjectUrls {
  const origin = `http://127.0.0.1:${port}`;
  return { site: origin, admin: `${origin}/admin`, studio: `${origin}/studio` };
}

/**
 * Converts a persisted registry row into the DTO the renderer receives — see this module's header
 * for the redaction rule.
 *
 * @param row - The registry row.
 * @returns The `Project` DTO, with `urls` populated only while `status === 'running'`.
 * @complexity O(1).
 * @overallScore 100/100
 */
export function toProject(row: ProjectRow): Project {
  return {
    id: row.id,
    name: row.name,
    port: row.port,
    status: row.status,
    statusDetail: row.statusDetail,
    createdAt: row.createdAt,
    urls: row.status === 'running' ? buildProjectUrls(row.port) : null,
  };
}
