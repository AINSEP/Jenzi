import { createRespawnPolicy } from '@jini-ai/sidecar/respawn-policy';
import { useEffect, useRef } from 'react';
import { captureScreen, measureScreen } from './capture';
import type { DesignHost } from './ports';
import type { Frame, Screen } from '../contract';

/** Answers the agent's screenshot requests and measures screen heights while a board is open. */
export function useBoardRenderer(id: string | undefined, boardId: string | undefined, screens: Screen[] | undefined, { tools: invoke, transport }: DesignHost) {
  const measured = useRef(new Map<string, { revision: number; html: string; frame: Frame }>());
  useEffect(() => {
    measured.current.clear();
  }, [id, boardId]);

  useEffect(() => {
    if (!id || !boardId) return;
    const controller = new AbortController();
    const signal = controller.signal;
    const viewId = crypto.randomUUID();
    let timer: ReturnType<typeof setTimeout>;
    let rendering = false;
    // Failed heartbeats wait longer, up to 5 s. The board never gives up.
    const backoff = createRespawnPolicy({ now: () => performance.now() },
      { backoffScheduleMs: [700, 1400, 2800, 5000], crashLoopMaxFailures: Number.MAX_SAFE_INTEGER });
    const poll = async () => {
      let delayMs = 350;
      try {
        const work = await invoke('design.capture.poll', { id, boardId, viewId, busy: rendering }, signal);
        backoff.reset();
        if (work && !rendering) {
          rendering = true;
          const complete = (body: unknown) => transport.completeCapture(work.requestId, viewId, body, signal);
          void captureScreen(work.screen, signal).then(async result => {
            if (!(await complete(result)).ok) await complete({ failed: true });
          }).catch(() => signal.aborted ? undefined : complete({ failed: true }).catch(() => {}))
            .finally(() => { rendering = false; });
        }
      } catch { // The next heartbeat reconnects if this board is still open.
        const decision = backoff.recordFailure({ isPortConflict: false });
        if (decision.action === 'retry') delayMs = decision.delayMs;
      }
      if (!signal.aborted) timer = setTimeout(poll, delayMs);
    };
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [id, boardId, invoke, transport]);

  useEffect(() => {
    if (!id || !boardId || !screens?.length) return;
    const controller = new AbortController();
    const signal = controller.signal;
    void (async () => {
      const ids = new Set(screens.map(screen => screen.id));
      for (const key of measured.current.keys()) if (!ids.has(key)) measured.current.delete(key);
      for (const screen of screens) {
        if (signal.aborted) return;
        const previous = measured.current.get(screen.id);
        if (previous?.revision === screen.revision || !screen.resources && previous?.html === screen.html && previous.frame === screen.frame) continue;
        const contentHeight = await measureScreen(screen, signal);
        if (screen.contentHeight !== contentHeight) {
          await invoke('design.screen.measure', { id, boardId, screenId: screen.id, revision: screen.revision, contentHeight }, signal);
        }
        if (!signal.aborted) measured.current.set(screen.id, screen);
      }
    })().catch(() => {});
    return () => controller.abort();
  }, [id, boardId, screens, invoke]);
}
