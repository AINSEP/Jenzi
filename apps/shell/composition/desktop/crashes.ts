// jini-first: glue — Route Electron's process events into the host's local incident log.
import type { App } from 'electron';
import type { ShellObservability } from '../../server/composition/observability.ts';

export function bindDesktopCrashes(app: Pick<App, 'on'>, record: ShellObservability['recordDesktopCrash']) {
  function processGone(processType: string, { reason, exitCode }: { reason: string; exitCode: number }) {
    if (reason === 'clean-exit' || reason === 'killed') return;
    // Child service names and window URLs can carry user data. Keep only Electron's outcome fields.
    record({ processType, reason, exitCode });
  }

  app.on('render-process-gone', (_event, _contents, details) => processGone('renderer', details));
  app.on('child-process-gone', (_event, details) => processGone(details.type, details));
}
