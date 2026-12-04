/**
 * @file The renderer's copy of its contract with Electron main — see the main-process half of this
 * build (owned by a separate agent working in parallel) for the authoritative shape. Declared here
 * rather than imported: a preload script and a Vite-bundled renderer are never part of the same
 * TypeScript program, so the two sides agreed this shape up front and each types it independently.
 *
 * `window.jenzi` is typed as optional (`?`) even though the contract promises it will always exist
 * once the preload lands — `./data/jenziClient.ts` is what actually enforces "never trust it's
 * there", so the type says the honest thing rather than papering over the one runtime state (the
 * bridge genuinely absent) every surface in this app has to be able to survive.
 */

/** Where a project's supervised process currently stands. */
export type ProjectStatus = 'stopped' | 'starting' | 'running' | 'failed';

/** The three origins a running project serves. Present on {@link Project.urls} only while
 *  `status === 'running'` — there is nothing live to point a `<webview>` at otherwise. */
export interface ProjectUrls {
  readonly site: string;
  readonly admin: string;
  readonly vibecoding: string;
}

/** One supervised project, as reported by the main process. */
export interface Project {
  readonly id: string;
  readonly name: string;
  readonly port: number;
  readonly status: ProjectStatus;
  /** A machine-readable code (e.g. `PORT_IN_USE`), never UI copy — see `./data/statusCopy.ts` for
   *  the mapping into a sentence. `null` when the current status needs no further explanation. */
  readonly statusDetail: string | null;
  /** ISO 8601. Rendered as relative time (`./data/relativeTime.ts`) rather than shown raw. */
  readonly createdAt: string;
  readonly urls: ProjectUrls | null;
}

export type StorageKind = 'sqlite' | 'supabase';

/**
 * A project's database choice at creation time. `sqlite` is zero-configuration and the default —
 * see `components/CreateProjectForm.tsx`'s doc for why the form never shows a token field for it.
 * Only these two exist; per `ADS-project-knowledge/reports/23-onboarding-flow-spec.md` §6, a
 * third ("custom") option in Tovu-Runner's own onboarding flow is UI-complete but a permanent
 * backend dead end — Jenzi does not repeat that shape, and does not show a disabled placeholder for
 * a provider that does not exist yet either.
 *
 * Mirrors `apps/desktop/src/project-storage.ts`'s `StorageConfig` exactly, including
 * `projectUrl` being REQUIRED for `supabase` — that module's landing resolved the spec's §7/§10
 * open question (the frozen contract once typed it optional) toward the stricter reading a token
 * alone cannot resolve to a project, so the UI never had a reason to make it optional either.
 * `resolveStorageDriver` in that module throws for `supabase` today (no driver registered yet) —
 * this form still offers it rather than hiding it, so that throw surfaces as this build's honest,
 * immediate failure instead of Tovu-Runner's silent permanent-dead-project shape.
 */
export type ProjectStorageInput =
  | { readonly kind: 'sqlite' }
  | { readonly kind: 'supabase'; readonly projectUrl: string; readonly token: string };

export interface CreateProjectInput {
  readonly name: string;
  readonly storage: ProjectStorageInput;
}

export interface JenziProjectsApi {
  list(): Promise<Project[]>;
  create(input: CreateProjectInput): Promise<Project>;
  start(id: string): Promise<Project>;
  stop(id: string): Promise<Project>;
  remove(id: string): Promise<void>;
  rename(id: string, name: string): Promise<Project>;
  /** @returns An unsubscribe function. This is the renderer's only source of project state after
   *  the initial {@link JenziProjectsApi.list} call — nothing in this app polls. */
  onChange(cb: (projects: Project[]) => void): () => void;
}

export interface JenziShellApi {
  openExternal(url: string): Promise<void>;
}

export interface JenziApi {
  readonly projects: JenziProjectsApi;
  readonly shell: JenziShellApi;
}

declare global {
  interface Window {
    /** Present once the preload script attaches it. Absent in a plain browser tab, and — for as
     *  long as the main-process half of this build is still landing — possibly absent even inside
     *  the desktop shell. Every call in `./data/jenziClient.ts` checks before touching it. */
    readonly jenzi?: JenziApi;
  }
}
