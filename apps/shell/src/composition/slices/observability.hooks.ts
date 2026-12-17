import { useEffect, useState } from 'react';
import { invoke } from '../../shared/api';
import type { MemoryStop } from '../../shared/contracts';

type Bridge = NonNullable<Window['jenziMemory']>;

/** Use the same sampler for a local browser tab without exposing the desktop preload. */
function browserMemory(): Bridge {
  let stop: MemoryStop | undefined;
  return {
    async getSnapshot(request) {
      const reading = await invoke('observability.memory', { panelOpen: request?.panelOpen ?? false });
      stop = reading.stop;
      if (!reading.snapshot) throw new Error('Memory readings are unavailable.');
      return reading.snapshot;
    },
    async stopPhonePreview(id) {
      if (!stop || stop.id !== id) throw new Error('This phone preview is no longer available.');
      await invoke('observability.memory_stop', stop);
    },
  };
}

function memoryPorts(bridge: Bridge) {
  return {
    getBridge: () => ({
      async getResources(request: { panelOpen: boolean }) {
        const snapshot = await bridge.getSnapshot(request).catch(() => null);
        return { snapshot, pollIntervalMs: request.panelOpen ? 5_000 : 60_000 };
      },
    }),
    get document() { return document; },
    setTimer: ({ run, delay }: { run: () => void; delay: number }) => window.setTimeout(run, delay),
    clearTimer: ({ id }: { id: number }) => window.clearTimeout(id),
    stopPreview: bridge.stopPhonePreview,
  };
}

export function useMemoryPorts() {
  const [ports, setPorts] = useState(() => window.jenziMemory && memoryPorts(window.jenziMemory));
  useEffect(() => {
    if (ports) return;
    const controller = new AbortController();
    void invoke('observability.memory', {}, controller.signal).then(({ available }) => {
      if (available && !controller.signal.aborted) setPorts(memoryPorts(browserMemory()));
    }).catch(() => { /* A disconnected or unsigned browser has no desktop resources. */ });
    return () => controller.abort();
  }, [ports]);
  return ports;
}
