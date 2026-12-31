import { createBrowserTelemetry, installBrowserErrorListeners, type BrowserTelemetry } from '@jini-ai/admin/browser';
import { UNAVAILABLE_ERROR_ID, type ActionFailureReporter } from '@jini-ai/core/errors/reporter';
import { createRendererFaultRelay, type IngressReceipt } from '@jini-ai/diagnostics/observability';
import { livePreviewRoute, rendererFaultPath } from '../shared/paths';
import { pagePaths } from '../shared/shell-pages';
import { createPagePaintRecorder, createPageTimings, type PageView } from '@jini-ai/observability/browser';
import { browserObservability } from '../shared/api';
import { navigation } from './history.hooks';

// jini-first: glue — Bind the relay to the local Jenzi shell's route and templates.
const shellPaths = new Set<string>([...Object.values(pagePaths), livePreviewRoute]);
const faultRelay = (source?: 'observability-request') => createRendererFaultRelay({
  async send(fault, { traceparent, signal }) {
    const response = await fetch(rendererFaultPath, {
      method: 'POST', keepalive: true, signal,
      headers: { 'Content-Type': 'application/json', ...(traceparent && { traceparent }),
        ...(source && { 'x-jenzi-fault': source }) },
      body: JSON.stringify(fault),
    });
    if (response.status === 202) return response.json() as Promise<IngressReceipt>;
  },
});
const relay = faultRelay();
const failedRead = faultRelay('observability-request');
export function reportObservabilityRequest() {
  return failedRead.report({ type: 'error', route: '/admin' + pagePaths.observability },
    AbortSignal.timeout(2000)).catch(() => undefined);
}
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

let pendingView: PageView | undefined;

/** Finish when React commits the current shell route. Lazy content may load later. */
export function shellCommitted(route: string) {
  if (!pendingView || navigation.readRoute({ base: '' }) !== route) return;
  pendingView.ready();
  pendingView = undefined;
}

/** Only fixed page templates are sent. Workspace IDs are used locally to see when the app changes. */
export function installPageMeasurements() {
  const readView = () => {
    const url = new URL(navigation.readRoute({ base: '' }), window.location.origin);
    const page = shellPaths.has(url.pathname) ? url.pathname : '/';
    return { page, app: page === pagePaths.workspace ? url.searchParams.get('app') : null };
  };
  let view = readView();
  const timings = createPageTimings({ observability: browserObservability });
  const paints = createPagePaintRecorder({ page: view.page, signals: browserObservability });
  const unsubscribe = navigation.subscribe({ base: '', onChange: () => {
    const next = readView();
    // Settings tabs and other query-only changes do not open another page.
    if (next.page === view.page && next.app === view.app) return;
    pendingView?.abandon();
    pendingView = timings.startView({ name: next.page });
    view = next;
    paints.moved({ page: view.page });
  } });
  return () => {
    unsubscribe();
    pendingView?.abandon();
    pendingView = undefined;
    timings.dispose();
    paints.dispose();
  };
}
