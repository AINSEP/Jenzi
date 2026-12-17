import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { phonePng } from './phone-runtime.mjs';

export const serial = '192.168.1.41:43831';
export const privateOutput = /192\.168\.1\.41|previous-run|other-process|other-tag|ghp_a{36}|\/Users\/owner|exp:\/\//;

// Simulate the process boundary only. The actual Agent Door backend still parses
// adb output and generates its temporary Maestro flow for each gesture.
export function androidDriver() {
  const calls = [], flows = [];
  const state = { installed: true, foreground: 'host.exp.exponent', transport: 7, maestro: true, serial, model: 'Atlas_Pixel' };
  const missing = binary => Object.assign(new Error(binary + ' not found'), { code: 'ENOENT' });
  async function run(binary, args, signal) {
    signal.throwIfAborted();
    calls.push([binary, ...args]);
    if (binary === 'maestro') {
      if (!state.maestro) throw missing(binary);
      assert.deepEqual(args.slice(0, 3), ['--udid', state.serial, 'test']);
      const file = await readFile(args.at(-1), 'utf8');
      flows.push(JSON.parse(file.trim().split('\n').at(-1)));
      return Buffer.alloc(0);
    }
    assert.equal(binary, 'adb');
    if (!state.installed) throw missing(binary);
    if (args.join(' ') === 'devices -l') return Buffer.from([
      'List of devices attached',
      state.serial + ' device product:fixture model:' + state.model + ' transport_id:' + state.transport,
      '192.168.1.42:38231 offline model:Offline transport_id:8',
      '192.168.1.43:38123 unauthorized model:Denied transport_id:9',
      'emulator-5554 device model:Simulator transport_id:10',
    ].join('\n'));
    assert.deepEqual(args.slice(0, 2), ['-s', state.serial]);
    const command = args.slice(2).join(' ');
    if (command === 'shell pm list packages host.exp.exponent') return Buffer.from('package:host.exp.exponent\n');
    if (command.startsWith('shell am start ')) return Buffer.from('Starting: Intent\n');
    if (command === 'shell dumpsys window') return Buffer.from('  mCurrentFocus=Window{abc u0 ' + state.foreground + '/.MainActivity}\n');
    if (command === 'shell pidof host.exp.exponent') return Buffer.from('5721\n');
    if (command === 'exec-out screencap -p') return Buffer.from(phonePng, 'base64');
    if (command.startsWith('logcat ')) {
      assert.ok(args.includes('--pid=5721'), 'Never fetch whole-device logs');
      const now = Date.now() / 1000;
      return Buffer.from([
        (now - 300) + ' 5721 5730 I ReactNativeJS: previous-run',
        now + ' 7624 7625 E ReactNativeJS: other-process',
        now + ' 5721 5730 I System: other-tag',
        now + ' 5721 5730 E ReactNativeJS: Missing total ghp_' + 'a'.repeat(36) + ' /Users/owner/Shop',
      ].join('\n'));
    }
    if (command.startsWith('shell input ') && !state.maestro) return Buffer.alloc(0);
    assert.fail('Unexpected device operation');
  }
  return { run, calls, flows, state };
}
