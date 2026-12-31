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
    .replace(/\b(?:https?|wss?|exp|file|blob|data):[^\s"'<>]+/gi, '[URL]')
    .replace(/(^|[\s(])(?:[a-z]:[\\/]|\/)[^\s"'<>]+/gi, '$1[path]')
    .replace(/\b(authorization\s*:\s*)(?:bearer\s+)?[^\s,;]+/gi, '$1[redacted]')
    .replace(/\b(?:bearer\s+\S+|gh[pousr]_\w+|github_pat_\w+|sk-[a-z0-9_-]{10,})/gi, '[redacted]')
    .replace(/\b((?:[\w-]*[_-])?(?:api[_-]?key|token|secret|password|cookie|session)["'\x60]?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|\x60[^\x60]*\x60|[^\s,;]+)/gi, '$1[redacted]')
    // This function is serialized into the preview. Keep the ASCII-only check self-contained.
    .replace(/\p{Cc}/gu, char => char.charCodeAt(0) <= 0x7f ? ' ' : char)
    .trim().slice(0, limit)
    .replace(/[\uD800-\uDBFF]$/u, '');
}

const blockedThings = {
  'connect-src': 'a connection to another address', 'img-src': 'a picture',
  'media-src': 'a sound or video', 'font-src': 'a font',
  'script-src': 'some code', 'style-src': 'a style sheet',
};

/**
 * The owner-facing wording for a blocked resource. The report itself keeps the browser's directive
 * name, which the repair turn and workspace.preview_status read.
 * @param {string} message
 */
export function plainPreviewMessage(message) {
  const blocked = /^CSP blocked ([a-z-]+)/.exec(message)?.[1];
  if (!blocked) return message;
  const directive = blocked.replace(/-(?:elem|attr)$/, '');
  const thing = Reflect.get(blockedThings, directive) ?? 'something the app tried to load';
  return 'The preview blocked ' + thing + '. Ask Jenzi to fix it so the app works without it.';
}

/**
 * Preserve the browser's actual generated coordinates without copying absolute
 * source paths, query strings, the thrown value, or a forged multiline message.
 * @param {unknown} value
 */
export function previewStack(value) {
  if (typeof value !== 'string') return undefined;
  const frames = [];
  for (const row of value.slice(0, 8192).split('\n')) {
    const match = /:(\d{1,8}):(\d{1,8})\)?\s*$/.exec(row);
    if (!match) continue;
    const file = /\bindex(?:-[\w-]{1,32})?\.js:\d+:\d+\)?\s*$/.test(row) ? 'index.js' : 'preview';
    frames.push('at ' + file + ':' + match[1] + ':' + match[2]);
    if (frames.length === 8) break;
  }
  return frames.length ? frames.join('\n') : undefined;
}

/**
 * @param {string} type
 * @param {(value: string, limit: number) => string} clean
 * @param {number} limit
 * @param {string} renderMessage
 * @param {typeof previewSnapshot} snapshot
 * @param {typeof previewStack} stackOf
 */
function installReporter(type, clean, limit, renderMessage, snapshot, stackOf) {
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
  /** @param {string} kind */
  const fallbackMessage = kind => {
    if (kind === 'render') return renderMessage;
    return kind === 'error' ? 'Runtime error' : 'Unhandled rejection';
  };
  /** @param {string} kind @param {unknown} value @param {string} [browserMessage] */
  const reportMessage = (kind, value, browserMessage) => {
    // ErrorEvent.message includes the exception type. Keep the original Error for its stack.
    let text = browserMessage || (typeof value === 'string' ? value : value instanceof Error ? value.message : '');
    // Chrome sends only "Uncaught " for a thrown DOMException (a blocked pushState), so read the Error itself.
    if (value instanceof Error && /^Uncaught\s*$/.test(text)) text = value.name + ': ' + value.message;
    return clean(text || '', limit) || fallbackMessage(kind);
  };
  /** @param {string} kind @param {unknown} value @param {string} [browserMessage] @param {string} [location] */
  const report = (kind, value, browserMessage, location) => {
    if (window.parent === window) return;
    const now = Date.now();
    if (now - started >= 1000) { started = now; count = 0; }
    if (++count > 30) return;
    const message = reportMessage(kind, value, browserMessage);
    const stack = (value instanceof Error && stackOf(value.stack)) || stackOf(location);
    // These previews are sandboxed on an opaque origin. The owner shell checks the posting frame.
    window.parent.postMessage({ type, kind, message, stack }, '*');
  };
  Reflect.set(window, '__jenziPreviewRenderFault', (/** @type {unknown} */ error) => {
    if (canTrack(error)) {
      if (recovered.has(error)) return;
      recovered.add(error);
    }
    report('render', error);
  });
  // Give the render boundary first ownership if React also fires a window error for it.
  window.addEventListener('error', event => setTimeout(() => {
    if (!canTrack(event.error) || !recovered.has(event.error)) {
      report('error', event.error, event.message, 'preview:' + event.lineno + ':' + event.colno);
    }
  }, 0));
  window.addEventListener('unhandledrejection', event => report('unhandledrejection', event.reason));
  window.addEventListener('securitypolicyviolation', event => {
    const port = /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):(\d{1,5})(?:\/|$)/.exec(event.blockedURI)?.[1];
    report('securitypolicyviolation', 'CSP blocked ' + event.effectiveDirective + (port ? ' to local port ' + port : ''),
      undefined, 'preview:' + event.lineNumber + ':' + event.columnNumber);
  });
  // Forward primitives only. Inspecting application objects can itself execute
  // getters, expose private data, or recursively trigger more logging.
  const levels = /** @type {const} */ (['log', 'info', 'warn', 'error']);
  for (const level of levels) {
    const original = console[level].bind(console);
    console[level] = (...args) => {
      original(...args);
      const text = args.slice(0, 8).filter(item => ['string', 'number', 'boolean'].includes(typeof item)).join(' ');
      if (text.trim()) report(level === 'error' ? 'console.error' : level, text);
    };
  }
}

// The isolated preview needs a self-contained redactor with no shell imports.
export const previewErrorScript = '(' + installReporter.toString() + ')(' +
  JSON.stringify(previewRuntimeEvent) + ', ' + redactPreviewMessage.toString() + ', ' + maxPreviewErrorLength +
  ', ' + JSON.stringify(previewRenderFailureMessage) + ', ' + previewSnapshot.toString() + ', ' + previewStack.toString() + ');';
