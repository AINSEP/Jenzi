// jini-first: glue — Hand Jenzi's own window session to Jini's storage flush at quit.
import type { App } from 'electron';
import { createStorageFlush } from '@jini-ai/desktop-host/shutdown';

/** Chromium writes localStorage to disk lazily, so a change made just before quit can be lost. */
export function bindStorageFlush(app: Pick<App, 'on'>, session: { flushStorageData(): void }) {
  const storage = createStorageFlush();
  storage.add({ session });
  app.on('will-quit', () => storage.flush());
}
