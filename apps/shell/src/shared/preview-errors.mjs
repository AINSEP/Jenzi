import { previewSnapshot } from './preview-snapshot.mjs';

export const previewRuntimeEvent = 'jenzi:preview-runtime-error';
export const maxPreviewErrorLength = 500;
export const previewRenderFailureMessage = 'Preview could not render';

/** Strip locations and common credential labels without serializing a stack or an arbitrary object.
 * @param {string} text
 * @param {number} limit
 */
export function redactPreviewMessage(text, limit) {
  return text.slice(0, 4096)
    .replace(/\b(?:https?|exp|file|blob|data):[^\s"'<>]+/gi, '[URL]')
    .replace(/(^|[\s(])(?:[a-z]:[\\/]|\/)[^\s"'<>]+/gi, '$1[path]')
    .replace(/\b(authorization\s*:\s*)(?:bearer\s+)?[^\s,;]+/gi, '$1[redacted]')
    .replace(/\b((?:[\w-]*[_-])?(?:api[_-]?key|token|secret|password)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, '$1[redacted]')
    // This function is serialized into the preview. Keep the ASCII-only check self-contained.
    .replace(/\p{Cc}/gu, char => char.charCodeAt(0) <= 0x7f ? ' ' : char)
    .trim().slice(0, limit);
}

/**
 * @param {string} type
 * @param {(value: string, limit: number) => string} clean
 * @param {number} limit
 * @param {string} renderMessage
 * @param {typeof previewSnapshot} snapshot
 */
function installReporter(type, clean, limit, renderMessage, snapshot) {
  // Only the embedding shell can request an app-defined hash route. Never click controls or visit another origin.
  window.addEventListener('message', event => {
    if (event.source !== window.parent || event.data?.type !== 'jenzi:preview-shot' || !event.ports[0]) return;
    const { screen } = event.data;
    if (screen !== undefined && (typeof screen !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(screen))) return;
    if (screen) location.hash = screen;
    const until = Date.now() + 3500;
    const ready = () => {
      const view = document.querySelector(screen ? '[data-jenzi-screen="' + screen + '"]' : '#root');
      if (view?.getClientRects().length && view.childNodes.length && getComputedStyle(view).visibility === 'visible') {
        requestAnimationFrame(() => {
          if (!event.data.snapshot) return event.ports[0].postMessage('ready');
          try { event.ports[0].postMessage({ nodes: snapshot() }); }
          catch { event.ports[0].postMessage('unavailable'); }
        });
      } else if (Date.now() < until) setTimeout(ready, 50);
    };
    requestAnimationFrame(ready);
  });
  let started = 0;
  let count = 0;
  const recovered = new WeakSet();
  /** @param {unknown} value */
  const canTrack = value => (value !== null && typeof value === 'object') || typeof value === 'function';
  /** @param {'error' | 'unhandledrejection' | 'render'} kind @param {unknown} value */
  const report = (kind, value) => {
    if (window.parent === window) return;
    const now = Date.now();
    if (now - started >= 1000) { started = now; count = 0; }
    if (++count > 30) return;
    const text = typeof value === 'string' ? value : value instanceof Error ? value.message : '';
    const message = kind === 'render' ? renderMessage
      : clean(text, limit) || (kind === 'error' ? 'Runtime error' : 'Unhandled rejection');
    // These previews are sandboxed on an opaque origin. The owner shell checks the posting frame.
    window.parent.postMessage({ type, kind, message }, '*');
  };
  Reflect.set(window, '__jenziPreviewRenderFault', (/** @type {unknown} */ error) => {
    if (canTrack(error)) {
      if (recovered.has(error)) return;
      recovered.add(error);
    }
    report('render', undefined);
  });
  // Give the render boundary first ownership if React also fires a window error for it.
  window.addEventListener('error', event => setTimeout(() => {
    if (!canTrack(event.error) || !recovered.has(event.error)) report('error', event.message);
  }, 0));
  window.addEventListener('unhandledrejection', event => report('unhandledrejection', event.reason));
}

export const previewErrorScript = '(' + installReporter.toString() + ')(' +
  JSON.stringify(previewRuntimeEvent) + ', ' + redactPreviewMessage.toString() + ', ' + maxPreviewErrorLength +
  ', ' + JSON.stringify(previewRenderFailureMessage) + ', ' + previewSnapshot.toString() + ');';
