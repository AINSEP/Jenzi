import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import { phonePng, phoneSource } from './phone-runtime.mjs';

/** Run the actual dev producer and a known throwing fixture. No inspector, user
 * source or socket-supplied JS executes. The receiver records the wire receipt. */
export async function connectBridge(t, { cwd, port, platform = 'ios', name = 'Birch', standalone = false }) {
  const origin = 'ws://127.0.0.1:' + port;
  const commands = [], received = [];
  const messages = new WebSocket(origin + '/message?role=' + platform);
  messages.addEventListener('message', e => commands.push(JSON.parse(e.data)));
  let captures = 0, onError, socket;
  const close = () => { socket?.close(); messages.close(); };
  t.after(close);
  await once(messages, 'open', { signal: AbortSignal.timeout(5000) });
  const scriptURL = 'http://127.0.0.1:' + port + '/index.bundle?platform=' + platform;
  const device = {
    __DEV__: true, URL, setTimeout, clearTimeout, console: { log() {}, warn() {}, error() {} },
    ErrorUtils: { getGlobalHandler: () => () => {}, setGlobalHandler: handler => { onError = handler; } },
    WebSocket: class extends WebSocket {
      constructor(url) {
        assert.equal(url, origin + '/_expo/plugins/jenzi-phone/device');
        super(url);
        socket = this;
        this.addEventListener('message', event => received.push(JSON.parse(event.data)));
      }
    },
    require(module) {
      if (module === 'react-native') return { Platform: { OS: platform },
        NativeModules: { SourceCode: { scriptURL, getConstants: () => ({ scriptURL }) } } };
      if (module === 'expo-device') return { modelName: name };
      if (module === 'react-native-view-shot') return {
        async captureScreen(options) {
          captures++;
          assert.equal(options.result, 'base64');
          assert.equal(options.format, 'png');
          await delay(100);
          return phonePng;
        },
      };
      throw new Error('Unexpected phone dependency');
    },
  };
  const script = standalone
    ? (await import('../../../../features/preview/src/server/phone-bridge-client.ts')).phoneBridgeClient
    : await readFile(join(cwd, 'jenzi-phone-dev.js'), 'utf8');
  runInNewContext(script, device, { timeout: 1000 });
  assert.equal(typeof onError, 'function', 'The dev client must observe errors before loading the app');
  assert.equal((await readFile(join(cwd, 'src/App.tsx'), 'utf8')).trim(), phoneSource);
  device.console.warn('Only one trolley left');
  try {
    runInNewContext('(' + phoneSource.slice('export default '.length) + ')()', device,
      { filename: 'src/App.tsx', timeout: 1000 });
  } catch (error) {
    error.componentStack = '\n    at TrolleyScreen (src/App.tsx:2:1)';
    onError(error, true);
  }
  const signal = AbortSignal.timeout(5000);
  const receipts = join(cwd, 'bridge-receipts.jsonl');
  let receipt;
  while (!receipt) {
    const lines = await readFile(receipts, 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return '';
    });
    if (lines.trim()) receipt = JSON.parse(lines.trim().split('\n').at(-1));
    else await delay(25, undefined, { signal });
  }
  t.diagnostic('Expo dev client WebSocket receipt ' + JSON.stringify(receipt));
  assert.deepEqual(receipt, { type: 'log', level: 'error', message: 'Missing trolley price', hasStack: true, hasComponent: true });
  return { close, commands, received, receipt, get captures() { return captures; } };
}
