const hello = 'jenzi:preview-storage';
const capacity = 256 * 1024;
type Entries = [string, string][];
type Change = ['set', string, string] | ['remove', string] | ['clear'];

/** The shell chooses the namespace from the mounted frame, never from an app message. */
export function bindPreviewStorage(appId: string, frames: () => (HTMLIFrameElement | null)[], onFailure: () => void) {
  const key = 'jenzi-preview-storage:' + appId;
  const ports = new Map<Window, MessagePort>();
  const read = () => new Map<string, string>(JSON.parse(localStorage.getItem(key) ?? '[]') as Entries);

  function receive(event: MessageEvent) {
    if (event.data !== hello || event.origin !== 'null' || !event.source || event.ports.length !== 1) return;
    const source = frames().find(frame => frame?.contentWindow === event.source)?.contentWindow;
    if (!source) return;
    const port = event.ports[0];
    ports.get(source)?.close();
    ports.set(source, port);
    const failed = () => { onFailure(); port.postMessage(null); };
    try { port.postMessage([...read()]); }
    catch { failed(); return; }
    port.onmessage = ({ data }: MessageEvent<Change>) => {
      if (!frames().some(frame => frame?.contentWindow === source) || !Array.isArray(data)) return;
      try {
        const entries = read();
        if (data[0] === 'set' && typeof data[1] === 'string' && typeof data[2] === 'string'
            && data[1].length + data[2].length <= capacity) entries.set(data[1], data[2]);
        else if (data[0] === 'remove' && typeof data[1] === 'string') entries.delete(data[1]);
        else if (data[0] === 'clear') entries.clear();
        else return;
        const serialized = JSON.stringify([...entries]);
        if (serialized.length > capacity) { failed(); return; }
        if (entries.size) localStorage.setItem(key, serialized);
        else localStorage.removeItem(key);
      } catch { failed(); }
    };
  }

  window.addEventListener('message', receive);
  return () => {
    window.removeEventListener('message', receive);
    for (const port of ports.values()) port.close();
  };
}

/** Serialized into opaque previews. Keep this function self-contained. */
function bootPreviewStorage(message: string, maxLength: number) {
  function startApp() {
    const start = () => {
      for (const entry of document.querySelectorAll<HTMLScriptElement>('script[data-jenzi-entry]')) {
        const script = document.createElement('script');
        for (const attr of entry.attributes) {
          if (attr.name !== 'data-jenzi-entry' && attr.name !== 'type') script.setAttribute(attr.name, attr.value);
        }
        if (entry.dataset.jenziEntry === 'module') script.type = 'module';
        script.async = false;
        script.text = entry.text;
        entry.replaceWith(script);
      }
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
    else start();
  }
  if (parent === window) { startApp(); return; }
  const channel = new MessageChannel();
  let entries: Map<string, string> | null;
  const open = (saved: Entries | null) => {
    entries = saved && new Map(saved);
    if (saved) {
      channel.port1.onmessage = () => { entries = null; };
    } else channel.port1.close();
    const check = () => {
      if (!entries) throw new DOMException('Preview storage is unavailable.', 'SecurityError');
      return entries;
    };
    const storage = {
      getItem: (key: string) => check().get(String(key)) ?? null,
      setItem(key: string, value: string) {
        const next = new Map(check());
        const item: [string, string] = [String(key), String(value)];
        next.set(...item);
        if (JSON.stringify([...next]).length > maxLength) throw new DOMException('Preview storage is full.', 'QuotaExceededError');
        entries = next;
        channel.port1.postMessage(['set', ...item]);
      },
      removeItem(key: string) { check().delete(String(key)); channel.port1.postMessage(['remove', String(key)]); },
      clear() { check().clear(); channel.port1.postMessage(['clear']); },
      key: (index: number) => [...check().keys()][index >>> 0] ?? null,
      get length() { return check().size; },
    };
    Object.defineProperty(window, 'localStorage', { configurable: true, get() { check(); return storage; } });
    startApp();
  };
  const timeout = setTimeout(() => open(null), 3000);
  channel.port1.onmessage = ({ data }: MessageEvent<Entries | null>) => { clearTimeout(timeout); open(data); };
  parent.postMessage(message, '*', [channel.port2]);
}

export const previewStorageScript = `<script>(${bootPreviewStorage.toString()})(${JSON.stringify(hello)}, ${capacity})</script>`;

/** Both pinned static builders produce script elements with external entry points. Hold them until hydration. */
export function enableStaticPreviewStorage(html: string) {
  return html.replace(/<script\b([^>]+\bsrc="[^"]+"[^>]*)><\/script>/gi, (_, attributes: string) => {
    const module = /\btype="module"/i.test(attributes);
    return `<script${attributes.replace(/\s+type="[^"]+"/i, '')} type="application/x-jenzi-preview" data-jenzi-entry="${module ? 'module' : 'classic'}"></script>`;
  }).replace(/<head\b[^>]*>/i, head => head + previewStorageScript);
}
