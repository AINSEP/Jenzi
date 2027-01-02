/** Standalone dev-only Expo entry. Its only peer is the Metro server that served
 * this bundle. No source, command line or callback comes from a device message. */
export function phoneBridgeClient(session: string) {
  return String.raw`if (__DEV__) {
  const start = () => {
    const { Platform, NativeModules, TurboModuleRegistry } = require('react-native');
    const source = TurboModuleRegistry?.get('SourceCode') || NativeModules.SourceCode;
    const script = source?.getConstants?.()?.scriptURL || source?.scriptURL;
    let origin = script && /^https?:\/\/[^/?#]+/.exec(script)?.[0];
    // Expo Go may have loaded the launch asset through a local cache.
    if (!origin) {
      const host = require('expo-constants').default.expoGoConfig?.debuggerHost;
      if (typeof host === 'string' && /^[\w.-]+:\d{1,5}$/.test(host)) origin = 'http://' + host;
    }
    if (!origin || !['ios', 'android'].includes(Platform.OS)) return;
    const name = require('expo-device').modelName || (Platform.OS === 'ios' ? 'iPhone' : 'Android');
    const backlog = [];
    let socket;
    const send = frame => {
      if (socket?.readyState === 1 && !(socket.bufferedAmount > 256000)) socket.send(JSON.stringify(frame));
    };
    const text = value => {
      if (typeof value === 'number' || typeof value === 'boolean') return String(value);
      if (typeof value !== 'string') return '';
      return value.length > 4096 ? '[Long console value omitted]' : value;
    };
    const report = (level, args) => {
      try {
        const error = args.find(arg => arg && typeof arg === 'object' && typeof arg.message === 'string');
        const message = text(args.slice(0, 12).map(arg => text(arg === error ? error?.message : arg)).join(' '));
        const frame = { type: 'log', level, message, stack: text(error?.stack), componentStack: text(error?.componentStack) };
        if (socket?.readyState !== 1) {
          if (backlog.length === 24) backlog.shift();
          backlog.push(frame);
        } else send(frame);
      } catch { /* A console argument must never break the app's own logging. */ }
    };
    for (const level of ['log', 'warn', 'error']) {
      const original = console[level];
      console[level] = (...args) => {
        report(level, args);
        return original.apply(console, args);
      };
    }
    const previous = globalThis.ErrorUtils?.getGlobalHandler?.();
    if (previous) globalThis.ErrorUtils.setGlobalHandler((error, fatal) => {
      report('error', [error]);
      return previous(error, fatal);
    });
    let pending;
    const capture = async event => {
      if (pending || typeof event.data !== 'string' || event.data.length > 128) return;
      let request;
      try { request = JSON.parse(event.data); } catch { return; }
      const id = request?.id;
      if (request?.type !== 'capture' || typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id)) return;
      pending = id;
      const timeout = setTimeout(() => { if (pending === id) pending = undefined; }, 5000);
      try {
        const { captureScreen } = require('react-native-view-shot');
        const data = await captureScreen({ result: 'base64', format: 'png' });
        if (pending === id) send({ type: 'capture', id, data: typeof data === 'string' && data.length <= 5333336 ? data : undefined });
      } catch { if (pending === id) send({ type: 'capture', id }); }
      finally {
        clearTimeout(timeout);
        if (pending === id) pending = undefined;
      }
    };
    let backoff = 1000;
    const connect = () => {
      const client = new WebSocket(origin.replace(/^http/, 'ws') + '/_expo/plugins/jenzi-phone/device');
      socket = client;
      client.onopen = () => {
        backoff = 1000;
        send({ type: 'hello', name, platform: Platform.OS, session: ${JSON.stringify(session)} });
        for (const frame of backlog.splice(0)) send(frame);
      };
      client.onmessage = capture;
      client.onclose = event => {
        pending = undefined;
        if (event.code === 1008) return;
        setTimeout(connect, backoff);
        backoff = Math.min(30000, backoff * 2);
      };
    };
    connect();
  };
  try { start(); } catch { /* A missing optional dev module must not prevent Expo from booting. */ }
}
`;
}

/** Packages the bridge runs with. Some only by trying, so a missing one would turn a phone control off without an error. */
export const phoneBridgePackages = [...new Set([...phoneBridgeClient('').matchAll(/require\('([^'.][^']*)'\)/g)].map(match => match[1]!))];
