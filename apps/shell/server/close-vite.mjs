import { setTimeout as delay } from 'node:timers/promises';

/** Vite 7.3's optimizer close() cancels only the bundle run it can see at that moment. A close
 * during the first dependency scan lets the scan finish afterwards and bundle into cacheDir (the
 * profile's .vite), so close() resolved while Vite was still writing there. Close only once the
 * optimizer is idle: the scan done and every discovered dependency's bundle run settled. The wait
 * has a limit so that an optimizer that never settles cannot keep the shell from closing.
 * @param {Pick<import('vite').ViteDevServer, 'environments' | 'close' | 'watcher'>} server
 * @param {{ idleLimitMs?: number, log?: (line: string) => void }} [options] */
export async function closeVite(server, { idleLimitMs = 60_000, log = console.warn } = {}) {
  const over = new AbortController();
  const limit = delay(idleLimitMs, true, { signal: over.signal }).catch(() => false);
  let busy = '';
  const idle = async () => {
    for (const [name, { depsOptimizer: optimizer }] of Object.entries(server.environments)) {
      if (!optimizer) continue;
      busy = name;
      /** @type {Promise<void>[]} */
      let settled = [];
      const pending = () => Object.values(optimizer.metadata?.discovered ?? {})
        .flatMap(({ processing }) => processing && !settled.includes(processing) ? [processing] : []);
      while (!over.signal.aborted && (optimizer.scanProcessing || pending().length)) {
        await optimizer.scanProcessing;
        const runs = pending();
        await Promise.allSettled(runs);
        settled = settled.concat(runs);
      }
    }
    return false;
  };
  try {
    if (await Promise.race([idle(), limit])) {
      log(`Jenzi is closing Vite although the ${busy} dependency optimizer was still busy after ${idleLimitMs} ms.`);
    }
  } finally {
    over.abort();
  }
  await server.close();
  // Vite closes its file watcher first and then lets requests in progress finish. Loading a file outside
  // the root adds it to the watcher, which reopens it and keeps the process alive, so close it again.
  await server.watcher.close();
}
