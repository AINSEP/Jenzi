/** Vite 7.2 starts a CLI exit hook even when Jenzi calls its programmatic APIs.
 * Keep the host's shutdown handler in charge so it can drain the phone session.
 */
export async function startEmbeddedVite<T>(start: () => Promise<T>): Promise<T> {
  const signalListeners = new Set(process.listeners('SIGTERM'));
  try {
    return await start();
  } finally {
    // Remove only the pinned Vite listener added by this startup, not other host listeners.
    for (const listener of process.listeners('SIGTERM')) {
      if (listener.name === 'parentSigtermCallback' && !signalListeners.has(listener)) {
        process.removeListener('SIGTERM', listener);
        process.stdin.removeListener('end', listener);
      }
    }
  }
}
