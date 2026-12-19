import { afterEach, expect, it, vi } from 'vitest';
import { createPhoneRuntime } from '../src/server/phone-dev.ts';

const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jSwQAAAAASUVORK5CYII=';
const address = '192.0.2.12';
const serial = 'ABC123';
const android = serial + ' device usb:1-2 product:sdk model:Pixel_8 transport_id:4';
const foreground = '  mCurrentFocus=Window{a8136 u0 host.exp.exponent/host.exp.exponent.experience.HomeActivity}';
const target = '786c839e-0df5-424a-860d-7d531080177f';
type Event = { type: 'connect'; id: string; name: string; platform: 'ios' | 'android'; peerAddress?: string }
  | { type: 'disconnect'; id: string };
const sessions: AbortController[] = [];
afterEach(() => {
  for (const session of sessions.splice(0)) session.abort();
  vi.restoreAllMocks();
});

// Exercise the runtime's real choice of source with no network, devices or host command execution.
function connected({ devices = android, peer = address, os = 'android', bridgeImage = '', focus = [foreground, foreground],
  usbImage = Buffer.from(pixel, 'base64'), disconnect = false }: {
  devices?: string; peer?: string; os?: 'ios' | 'android'; bridgeImage?: string; focus?: readonly string[];
  usbImage?: Buffer; disconnect?: boolean;
} = {}) {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json([]));
  const session = new AbortController();
  sessions.push(session);
  let notify: (event: Event) => void;
  const commands: string[] = [];
  let focusIndex = 0;
  const transport = {
    listen(callback: (event: Event) => void) { notify = callback; return () => {}; },
    capture: vi.fn(async () => bridgeImage || undefined),
  };
  async function usbRun(binary: string, args: readonly string[], signal: AbortSignal) {
    signal.throwIfAborted();
    const command = [binary, ...args].join(' ');
    commands.push(command);
    if (command === 'adb devices -l') return Buffer.from('List of devices attached\n' + devices + '\n');
    if (/^adb -s \w+ shell ip -o -4 addr show$/.test(command)) return Buffer.from('3: wlan0 inet ' + address + '/24 scope global wlan0');
    if (command === 'adb -s ABC123 shell dumpsys window') return Buffer.from(focus[focusIndex++] ?? '');
    if (command === 'adb -s ABC123 exec-out screencap -p') {
      if (disconnect) notify({ type: 'disconnect', id: target });
      return usbImage;
    }
    throw new Error('Unexpected device command');
  }
  const options = { origin: 'http://127.0.0.1:18081', signal: session.signal, emit() {}, bridge: transport, usbRun };
  const runtime = createPhoneRuntime(options);
  notify!({ type: 'connect', id: target, name: 'Pixel 8', platform: os, peerAddress: peer });
  const capture = (id = target) => runtime.control('capture', id, session.signal);
  return { capture, commands, transport, runtime };
}

it('prefers the active app bridge and never asks USB about valid captures or stale targets', async () => {
  const { capture, commands, transport, runtime } = connected({ bridgeImage: pixel });
  expect(runtime.snapshot().devices).toMatchObject([{ id: target, platform: 'android', name: 'Pixel 8' }]);
  await expect(capture('unrelated')).rejects.toThrow(/disconnected/i);
  expect(transport.capture).not.toHaveBeenCalled();
  expect((await capture()).screenshot).toBe(pixel);
  expect(transport.capture).toHaveBeenCalledOnce();
  expect(commands).toEqual([]);
});

it('uses only the matching wired Android serial with Expo Go in front before and after the PNG', async () => {
  const { commands, capture } = connected({ peer: '::ffff:' + address });
  expect((await capture()).screenshot).toBe(pixel);
  expect(commands).toEqual([
    'adb devices -l', 'adb -s ABC123 shell ip -o -4 addr show', 'adb -s ABC123 shell dumpsys window',
    'adb -s ABC123 exec-out screencap -p', 'adb -s ABC123 shell dumpsys window',
  ]);
});

it.each([
  ['another phone', { peer: '192.0.2.120' }],
  ['multiple possible phones', { devices: android + '\n' + android.replace(serial, 'XYZ123') }],
  ['an unauthorized USB phone', { devices: android.replace(' device ', ' unauthorized ') }],
  ['wireless debugging', { devices: '192.0.2.12:5555 device model:Pixel_8 transport_id:9' }],
  ['an emulator', { devices: android.replace(serial, 'emulator-5554') }],
  ['another foreground app', { focus: [foreground.replace('host.exp.exponent/', 'host.exp.exponent.fake/')] }],
] as const)('never captures %s', async (_reason, options) => {
  const { capture, commands } = connected(options);
  expect((await capture()).screenshot).toBeUndefined();
  expect(commands.some(command => command.includes('screencap'))).toBe(false);
});

it('does not substitute a desktop or simulator image for an iPhone without bridge pixels', async () => {
  const { commands, capture } = connected({ os: 'ios' });
  expect((await capture()).screenshot).toBeUndefined();
  expect(commands).toEqual([]);
});

it.each([
  ['invalid PNG', { usbImage: Buffer.from('not a PNG') }],
  ['changed foreground', { focus: [foreground, 'mCurrentFocus=null'] }],
  ['device disconnected', { disconnect: true }],
] as const)('discards the USB result after %s', async (_reason, options) => {
  const { commands, capture } = connected(options);
  const result = await capture().catch((error: Error) => {
    expect(error.message).toMatch(/disconnected/i);
    return { screenshot: undefined };
  });
  expect(commands).toContain('adb -s ABC123 exec-out screencap -p');
  expect(result.screenshot).toBeUndefined();
});
