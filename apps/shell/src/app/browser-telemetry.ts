import { createBrowserTelemetry, installBrowserErrorListeners, type BrowserTelemetry } from '@jini-ai/admin/browser';
import { UNAVAILABLE_ERROR_ID, type ActionFailureReporter } from '@jini-ai/core/errors/reporter';
import { createRendererFaultRelay, type IngressReceipt } from '@jini-ai/diagnostics/observability';
import { livePreviewRoute, rendererFaultPath } from '../shared/paths';
import { pagePaths } from '../shared/shell-pages';

// jini-first: glue — Bind the relay to the local Jenzi shell's route and templates.
const shellPaths = new Set<string>([...Object.values(pagePaths), livePreviewRoute]);
const relay = createRendererFaultRelay({
  async send(fault, { traceparent, signal }) {
    const response = await fetch(rendererFaultPath, {
      method: 'POST', keepalive: true, signal,
      headers: { 'Content-Type': 'application/json', ...(traceparent && { traceparent }) },
      body: JSON.stringify(fault),
    });
    if (response.status === 202) return response.json() as Promise<IngressReceipt>;
  },
});
const collector = createBrowserTelemetry({
  async send(payload) {
    if (payload.type === 'error') await relay.report({ type: payload.type, route: payload.route });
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
    // The receipt arrives after this synchronous reporter returns.
    return { errorId: UNAVAILABLE_ERROR_ID };
  },
};

export function installRendererTelemetry() {
  collector.setSignedIn(true); // The receiving Node route independently enforces local-owner provenance.
  return installBrowserErrorListeners({ target: window, telemetry: { reportError } });
}
