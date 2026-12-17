/** Standalone dev-only Expo entry. Its only peer is the Metro server that served
 * this bundle. No source, command line or callback comes from a device message. */
export const phoneBridgeClient = String.raw`if (__DEV__) {
  const start = () => {
    const { Platform, NativeModules } = require('react-native');
    const source = NativeModules.SourceCode;
    const script = source?.getConstants?.().scriptURL || source?.scriptURL;
    const origin = script && /^https?:\/\/[^/?#]+/.exec(script)?.[0];
    if (!origin || !['ios', 'android'].includes(Platform.OS)) return;
    const socket = new WebSocket(origin.replace(/^http/, 'ws') + '/_expo/plugins/jenzi-phone/device');
    const name = require('expo-device').modelName || (Platform.OS === 'ios' ? 'iPhone' : 'Android');
    const backlog = [];
    const send = frame => {
      if (socket.readyState === 1 && !(socket.bufferedAmount > 256000)) socket.send(JSON.stringify(frame));
    };
    socket.onopen = () => {
      send({ type: 'hello', name, platform: Platform.OS });
      for (const frame of backlog.splice(0)) send(frame);
    };
    socket.onclose = () => { backlog.length = 0; };
    const text = value => {
      if (typeof value === 'number' || typeof value === 'boolean') return String(value);
      if (typeof value !== 'string') return '';
      return value.length > 4096 ? '[Long console value omitted]' : value;
    };
    const report = (level, args) => {
      if (socket.readyState > 1) return;
      try {
        const error = args.find(arg => arg && typeof arg === 'object' && typeof arg.message === 'string');
        const message = text(args.slice(0, 12).map(arg => text(arg === error ? error?.message : arg)).join(' '));
        const frame = { type: 'log', level, message, stack: text(error?.stack), componentStack: text(error?.componentStack) };
        if (socket.readyState === 0) {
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
    let busy = false;
    socket.onmessage = async event => {
      if (busy || typeof event.data !== 'string' || event.data.length > 128) return;
      let request;
      try { request = JSON.parse(event.data); } catch { return; }
      const id = request?.id;
      if (request?.type !== 'capture' || typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id)) return;
      busy = true;
      try {
        const { captureScreen } = require('react-native-view-shot');
        const data = await captureScreen({ result: 'base64', format: 'png' });
        send({ type: 'capture', id, data: typeof data === 'string' && data.length <= 5333336 ? data : undefined });
      } catch { send({ type: 'capture', id }); }
      finally { busy = false; }
    };
  };
  try { start(); } catch { /* A missing optional dev module must not prevent Expo from booting. */ }
}
`;
