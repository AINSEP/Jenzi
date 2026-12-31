import { afterEach, vi } from 'vitest';

// The probe returns null. React owns state, scheduling and effect cleanup, while
// the host only needs a root and event targets for delegated listeners.
export function hookContainer() {
  const window = Object.assign(new EventTarget(), { HTMLIFrameElement: class {} });
  const document = Object.assign(new EventTarget(), { nodeType: 9, defaultView: window, documentElement: { dataset: {} } });
  vi.stubGlobal('window', window);
  vi.stubGlobal('document', document);
  return Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument: document }) as unknown as HTMLElement;
}

export function hookView<T, Element>(
  useValue: () => T,
  element: (component: () => null) => Element,
  createRoot: (container: HTMLElement) => { render(node: Element): void; unmount(): void },
  flush: (work: () => void) => void,
) {
  const root = createRoot(hookContainer());
  let current: T;
  function Probe() {
    current = useValue();
    return null;
  }
  const render = () => flush(() => root.render(element(Probe)));
  mounted.push(root);
  render();
  return { read: () => current, render };
}

const mounted: { unmount(): void }[] = [];
afterEach(async () => {
  for (const root of mounted.splice(0)) root.unmount();
  await new Promise(resolve => setImmediate(resolve));
  vi.unstubAllGlobals();
});
