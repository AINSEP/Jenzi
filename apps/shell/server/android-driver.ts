import { isIPv4 } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { createPhoneBackend, PhoneError, type PhoneAction, type PhoneDevice } from '@jini-ai/agent-door/phone';
import { redactSecrets, ToolInputError } from '@jini-ai/core';
import { execFileBytes } from '@jini-ai/platform/shell';
import { phonePng } from './composition/slices/preview.ts';
import type { AndroidPhoneResult } from '../composition/preview-contract.ts';

export type AndroidPhoneRun = (binary: 'adb' | 'maestro', args: string[], signal: AbortSignal) => Promise<Buffer>;
export type AndroidTarget = { device: PhoneDevice; transport: string };
const expo = 'host.exp.exponent';
const invalid = (message: string) => new ToolInputError({ message });
const unavailable = () => invalid('Keep this preview open in Expo Go on the chosen Android phone and try again.');

const execute: AndroidPhoneRun = async (binary, args, signal) => {
  // Keep the owner's pairing profile but never inherit app credentials or adb socket overrides.
  const { PATH, HOME, ANDROID_USER_HOME, ANDROID_HOME, JAVA_HOME } = process.env;
  const result = await execFileBytes({ command: binary, args, env: { PATH, HOME, ANDROID_USER_HOME, ANDROID_HOME, JAVA_HOME } },
    { maxStdoutBytes: 4_000_000, maxStderrBytes: 4_000_000, timeoutMs: binary === 'adb' ? 5000 : 20_000, signal });
  if (result.ok) return Buffer.from(result.stdout.buffer, result.stdout.byteOffset, result.stdout.byteLength);
  if (result.reason === 'missing-binary') throw Object.assign(new Error('Android tool is missing.'), { code: 'ENOENT' });
  throw new Error('Android command failed.');
};

function wireless(serial: string) {
  const [address, port, extra] = serial.split(':');
  return (address && isIPv4(address) && !address.startsWith('127.') && port && /^\d{1,5}$/.test(port)
    && Number(port) > 0 && Number(port) <= 65535 && extra === undefined)
    || /^adb-[\w.-]{1,128}\._adb-tls-connect\._tcp\.?$/.test(serial);
}

function inputFallback(action: PhoneAction) {
  if (action.kind === 'tap' && typeof action.target !== 'string') return ['tap', String(action.target.x), String(action.target.y)];
  if (action.kind === 'swipe') return ['swipe', action.from.x, action.from.y, action.to.x, action.to.y, action.durationMs].map(String);
  // adb joins argv into a remote shell line. Only pass inert tokens and Android's space escape.
  if (action.kind === 'type' && /^[a-zA-Z0-9_.@ -]+$/.test(action.text)) return ['text', action.text.replaceAll(' ', '%s')];
  throw invalid('Maestro is unavailable. For adb typing, use plain letters, numbers, spaces, periods, @, underscores or hyphens.');
}

function scopedLogs(rows: string[], pid: string) {
  const messages = rows.flatMap(row => {
    const line = /^\s*\d+\.\d+\s+(\d+)\s+\d+\s+[VDIWEF]\s+ReactNativeJS\s*:\s*(.*)$/.exec(row);
    return line?.[1] === pid && line[2] && line[2].length <= 16_384 ? [line[2]] : [];
  });
  return redactSecrets({ input: messages.join('\n') })
    .replace(/\/(?:Users|home)\/[^/\s]+|[A-Z]:\\Users\\[^\\\s]+/gi, '~')
    .replace(/exps?:\/\/\S+/gi, '[Expo URL]').slice(-4000);
}

export function androidDriver(signal: AbortSignal, run: AndroidPhoneRun = execute) {
  async function command(binary: 'adb' | 'maestro', args: string[]) {
    signal.throwIfAborted();
    try {
      const bytes = await run(binary, args, signal);
      signal.throwIfAborted();
      return bytes;
    } catch (error) {
      signal.throwIfAborted();
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
        if (binary === 'adb') throw invalid('adb is missing. On Mac, run brew install android-platform-tools, then pair the phone using Wireless debugging.');
        throw new PhoneError('missing_binary', 'Maestro is unavailable.');
      }
      // The injected runner may report sensitive device details.
      throw invalid('Could not reach Android. Check Wireless debugging and authorize this computer on the phone.');
    }
  }

  async function list(): Promise<AndroidTarget[]> {
    const transports = new Map<string, string>();
    const discovery = createPhoneBackend({}, {
      shutdownSync() {},
      async run(binary, ...args) {
        // This host never probes iOS, starts an emulator, or installs anything.
        if (binary !== 'adb') throw new PhoneError('missing_binary', 'Android devices only.');
        if (args.join(' ') !== 'devices -l') throw unavailable();
        const bytes = await command('adb', args);
        for (const row of bytes.toString().split(/\r?\n/)) {
          const match = /^(\S+)\s+device\s+.*\btransport_id:(\d+)\b/.exec(row);
          if (match?.[1] && match[2] && wireless(match[1])) transports.set(match[1], match[2]);
        }
        return bytes;
      },
    });
    const devices = await discovery.list().catch(error => {
      if (error instanceof PhoneError && error.code === 'missing_binary') return [];
      throw error;
    });
    return devices.flatMap(device => {
      const transport = transports.get(device.id);
      return device.platform === 'android' && device.kind === 'device' && device.state === 'device' && transport
        ? [{ device, transport }] : [];
    });
  }

  async function perform({ device }: AndroidTarget, action: PhoneAction, expectedPid?: string) {
    const adb = (...args: string[]) => command('adb', ['-s', device.id, ...args]);
    async function foreground(afterLaunch = false) {
      // Android's am start can return before a cold Expo Go reaches the foreground.
      // Never wait through a focus change to issue an input or capture command.
      const until = Date.now() + (afterLaunch ? 5000 : 0);
      for (;;) {
        const output = (await adb('shell', 'dumpsys', 'window')).toString();
        const focus = output.split(/\r?\n/).filter(line => /^\s*mCurrentFocus=/.test(line));
        if (focus.length === 1 && /mCurrentFocus=Window\{\S+\s+u\d+\s+host\.exp\.exponent\//.test(focus[0])) break;
        if (Date.now() >= until) throw unavailable();
        await delay(200, undefined, { signal });
      }
      const pid = (await adb('shell', 'pidof', expo)).toString().trim();
      if (!/^[1-9]\d{0,8}$/.test(pid) || (expectedPid && pid !== expectedPid)) throw unavailable();
      return pid;
    }

    const opening = action.kind === 'open_url';
    const pid = opening && !expectedPid ? undefined : await foreground();
    const backend = createPhoneBackend({}, {
      shutdownSync() {},
      async run(binary, ...args) {
        if (args[1] !== device.id) throw unavailable();
        if (binary === 'maestro' && args[0] === '--udid' && args[2] === 'test') {
          try { return await command('maestro', args); }
          catch (error) {
            if (!(error instanceof PhoneError && error.code === 'missing_binary')) throw error;
            return adb('shell', 'input', ...inputFallback(action));
          }
        }
        if (binary !== 'adb' || args[0] !== '-s') throw unavailable();
        if (action.kind === 'logs' && args[2] === 'logcat' && pid) return command('adb', [...args, '--pid=' + pid]);
        if (opening && args[2] === 'shell' && args[3] === 'am') {
          const output = await command('adb', [...args, '-p', expo]);
          if (/\b(?:error|exception)\b/i.test(output.toString())) throw unavailable();
          return output;
        }
        if ((opening && args[3] === 'pm') || (action.kind === 'screenshot' && args[2] === 'exec-out')) return command('adb', args);
        throw unavailable();
      },
    });
    const result = await backend.execute(device, action).catch(error => {
      if (error instanceof ToolInputError) throw error;
      if (error instanceof PhoneError && error.code === 'expo_missing') throw invalid('Install Expo Go on the selected Android phone first.');
      throw unavailable();
    });
    const current = await foreground(opening);
    if (pid && current !== pid) throw unavailable();
    const output: AndroidPhoneResult = { sent: true };
    if (action.kind === 'screenshot') {
      const png = result instanceof Uint8Array && phonePng(Buffer.from(result).toString('base64'));
      if (!png) throw invalid('Android did not return a valid PNG screenshot.');
      output.screenshot = png;
    }
    if (action.kind === 'logs' && pid && Array.isArray(result)) output.logs = scopedLogs(result as string[], pid);
    return { pid: current, output };
  }
  return { list, perform };
}
