export const previewRuntimeEvent = 'jenzi:preview-runtime-error';
export const maxPreviewErrorLength = 500;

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
    .replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, limit);
}

/**
 * @param {string} type
 * @param {(value: string, limit: number) => string} clean
 * @param {number} limit
 */
function installReporter(type, clean, limit) {
  let started = 0;
  let count = 0;
  /** @param {'error' | 'unhandledrejection'} kind @param {unknown} value */
  const report = (kind, value) => {
    if (window.parent === window) return;
    const now = Date.now();
    if (now - started >= 1000) { started = now; count = 0; }
    if (++count > 30) return;
    const text = typeof value === 'string' ? value : value instanceof Error ? value.message : '';
    const message = clean(text, limit) || (kind === 'error' ? 'Runtime error' : 'Unhandled rejection');
    // These previews are sandboxed on an opaque origin. The owner shell checks the posting frame.
    window.parent.postMessage({ type, kind, message }, '*');
  };
  window.addEventListener('error', event => report('error', event.message));
  window.addEventListener('unhandledrejection', event => report('unhandledrejection', event.reason));
}

export const previewErrorScript = '(' + installReporter.toString() + ')(' +
  JSON.stringify(previewRuntimeEvent) + ', ' + redactPreviewMessage.toString() + ', ' + maxPreviewErrorLength + ');';
