/**
 * @module preload
 *
 * The desktop shell's `contextBridge` surface — the "something behind it" `main.ts`'s former
 * module doc said did not exist yet. Exposes exactly the project registry's lifecycle verbs
 * (`project-supervisor.ts`, via `main.ts`'s `ipcMain.handle` wiring) plus one narrow shell
 * operation. Nothing else crosses this boundary, and the shape here must match
 * `project-contracts.ts`'s frozen contract exactly — that file is the single source of truth for
 * both this preload and the renderer coded against it.
 *
 * Runs with `contextIsolation: true` and `sandbox: true` (`main.ts`'s `createBrowserWindow`), so
 * `contextBridge.exposeInMainWorld` is the only way anything here reaches the page: every exposed
 * method is a thin `ipcRenderer.invoke`/`ipcRenderer.on` wrapper, and no Node API, filesystem, or
 * child-process surface reaches the renderer directly through it.
 */
import { contextBridge, ipcRenderer } from 'electron';
import type { IpcRendererEvent } from 'electron';

import { PROJECT_IPC_CHANNELS, SHELL_IPC_CHANNELS } from './project-contracts.js';
import type { CreateProjectInput, Project } from './project-contracts.js';

const jenzi = {
  projects: {
    list: (): Promise<Project[]> => ipcRenderer.invoke(PROJECT_IPC_CHANNELS.list),
    create: (input: CreateProjectInput): Promise<Project> =>
      ipcRenderer.invoke(PROJECT_IPC_CHANNELS.create, input),
    start: (id: string): Promise<Project> => ipcRenderer.invoke(PROJECT_IPC_CHANNELS.start, id),
    stop: (id: string): Promise<Project> => ipcRenderer.invoke(PROJECT_IPC_CHANNELS.stop, id),
    remove: (id: string): Promise<void> => ipcRenderer.invoke(PROJECT_IPC_CHANNELS.remove, id),
    rename: (id: string, name: string): Promise<Project> =>
      ipcRenderer.invoke(PROJECT_IPC_CHANNELS.rename, id, name),
    /**
     * Subscribes to registry changes, pushed from the main process after every mutation.
     * @returns An unsubscribe function — call it to stop listening (e.g. on component unmount).
     */
    onChange(callback: (projects: Project[]) => void): () => void {
      const listener = (_event: IpcRendererEvent, projects: Project[]): void => callback(projects);
      ipcRenderer.on(PROJECT_IPC_CHANNELS.changed, listener);
      return () => ipcRenderer.removeListener(PROJECT_IPC_CHANNELS.changed, listener);
    },
  },
  shell: {
    /** Opens `url` in the OS default browser. The main-process handler refuses anything that is
     *  not http/https on loopback — see `main.ts`'s `isOpenableExternalUrl`. */
    openExternal: (url: string): Promise<void> => ipcRenderer.invoke(SHELL_IPC_CHANNELS.openExternal, url),
  },
};

contextBridge.exposeInMainWorld('jenzi', jenzi);

export type JenziBridge = typeof jenzi;
