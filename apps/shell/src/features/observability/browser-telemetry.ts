import { createBrowserTelemetry, installBrowserErrorListeners, type BrowserTelemetry } from '@jini-ai/admin/browser';
import { UNAVAILABLE_ERROR_ID, type ActionFailureReporter } from '@jini-ai/core/errors/reporter';
import { livePreviewRoute } from '../../shared/paths';
import { pagePaths } from '../../shared/shell-pages';

// Tovu binds the collector to its admin client. Jenzi has only the loopback owner relay.
const shellPaths = new Set<string>([...Object.values(pagePaths), livePreviewRoute]);
const collector = createBrowserTelemetry({
  async send(payload) {
    if (payload.type !== 'error') return;
    // Keep Jini's fingerprint in the renderer. Only fixed fields leave it.
    await fetch('/api/admin/v1/telemetry', { method: 'POST', keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'error', route: payload.route, message: 'Renderer fault', stack: '' }),
    });
  },
  nowMs: Date.now,
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
}, { initialRoute: '/admin' });

let route = '/admin';
const reportError: BrowserTelemetry['reportError'] = ({ error }) => {
  const path = window.location.pathname;
  // The CMS wire requires an /admin template. No query, fragment or unrecognized path is sent.
  const template = path !== '/' && shellPaths.has(path) ? '/admin' + path : '/admin';
  if (template !== route) {
    route = template;
    collector.setRoute(route);
  }
  collector.reportError({ error });
};

export const rendererReporter: ActionFailureReporter = {
  record({ error }) {
    reportError({ error });
    // The published 204 relay cannot return the durable error ID.
    return { errorId: UNAVAILABLE_ERROR_ID };
  },
};

export function installRendererTelemetry() {
  collector.setSignedIn(true); // The receiving Node route independently enforces local-owner provenance.
  return installBrowserErrorListeners({ target: window, telemetry: { reportError } });
}
