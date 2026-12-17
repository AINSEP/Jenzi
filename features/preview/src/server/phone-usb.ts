import { execFile } from 'node:child_process';
import { isIPv4 } from 'node:net';
import { phonePng } from './phone-diagnostics.ts';

export type UsbRun = (binary: 'adb', args: string[], signal: AbortSignal) => Promise<Buffer>;

// As in Jini's Android driver, pin every action to its serial and keep raw output out of errors.
const execute: UsbRun = (binary, args, signal) => new Promise((resolve, reject) => {
  // adb needs its normal USB pairing profile, not the shell's credentials or socket overrides.
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, ANDROID_USER_HOME: process.env.ANDROID_USER_HOME };
  execFile(binary, args, { env, encoding: 'buffer', signal, maxBuffer: 4_000_000, timeout: 3000, killSignal: 'SIGKILL' },
    (error, output) => error ? reject(new Error('Android USB capture unavailable.')) : resolve(output));
});

function wiredSerials(list: string) {
  return list.split(/\r?\n/).flatMap(line => {
    const [serial, state, ...details] = line.trim().split(/\s+/);
    if (state !== 'device' || !details.some(token => /^usb:\S+$/.test(token))) return [];
    if (!/^[A-Za-z0-9_][\w.-]{0,127}$/.test(serial) || serial.startsWith('emulator-')) return [];
    return [serial];
  });
}

function expoVisible(output: Buffer) {
  const focus = output.toString().split(/\r?\n/).filter(line => /^\s*mCurrentFocus=/.test(line));
  return focus.length === 1 && /mCurrentFocus=Window\{\S+\s+u\d+\s+host\.exp\.exponent\//.test(focus[0]);
}

/** Only the Metro socket's observed LAN address can bind a live app to a wired device.
 * A display name, OS hint or single attached phone is insufficient. Never fall back to the desktop. */
export async function captureAndroidUsb(peer: string, signal: AbortSignal, run: UsbRun = execute) {
  const address = peer.replace(/^::ffff:/i, '');
  if (!isIPv4(address) || address.startsWith('127.') || address === '0.0.0.0') return;
  const adb = (...args: string[]) => {
    signal.throwIfAborted();
    return run('adb', args, signal);
  };
  try {
    const candidates = wiredSerials((await adb('devices', '-l')).toString());
    const matches: string[] = [];
    for (const serial of candidates) {
      const interfaces = (await adb('-s', serial, 'shell', 'ip', '-o', '-4', 'addr', 'show')).toString();
      if ([...interfaces.matchAll(/\binet\s+([\d.]+)\//g)].some(match => match[1] === address)) matches.push(serial);
    }
    if (matches.length !== 1) return;
    const device = (...args: string[]) => adb('-s', matches[0], ...args);
    const focused = async () => expoVisible(await device('shell', 'dumpsys', 'window'));
    if (!await focused()) return;
    const bytes = await device('exec-out', 'screencap', '-p');
    if (!await focused() || signal.aborted) return;
    return phonePng(bytes.toString('base64'));
  } catch {
    // Missing platform tools, permission denial and unplugging all leave manual attachment available.
    return undefined;
  }
}
