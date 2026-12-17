import { isIPv4 } from 'node:net';
import { networkInterfaces } from 'node:os';
import { ToolInputError } from '@jini-ai/core';
import { build } from 'esbuild';
import { isProjectModule, type WorkspaceSource } from '../src/shared/contracts.ts';
import type { AgentToolScope } from './project-tools.ts';

export const localServerCapability = {
  description: 'Manage this open app’s temporary stateful HTTP server. Start with a self-contained server/worker.ts exporting default { async fetch(request) { return Response.json(...) } }. No imports, Node, secrets or outgoing network. GET/POST text or JSON up to 64 KiB. Use the returned URL as a private capability. Loopback by default. Request lan only when the owner wants other devices to join. It requires a separate approval card. Use status, or stop with the current sessionId.',
  risk: 'write', properties: {
    action: { type: 'string', enum: ['start', 'status', 'stop'] }, entry: { type: 'string' },
    access: { type: 'string', enum: ['loopback', 'lan'] }, sessionId: { type: 'string' },
  }, required: ['action'], inputExample: { action: 'start', entry: 'server/worker.ts' },
} as const;

function privateAddress(host?: string): host is string {
  return !!host && isIPv4(host) && /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(host);
}

export function localServerLanAddress() {
  return Object.entries(networkInterfaces()).filter(([name]) => !/^(?:utun|tun|tap|awdl|llw|docker|veth|vmnet)/.test(name))
    .flatMap(([, rows]) => rows ?? []).find(row => !row.internal && privateAddress(row.address))?.address;
}

// Compile the exact saved string in memory. Never resolve an import against
// the machine, run project scripts or interpolate user code into a document.
async function compile(entry: string, contents: string) {
  try {
    const result = await build({
      stdin: { sourcefile: entry, contents, loader: /\.tsx?$/.test(entry) ? 'ts' : 'js' },
      write: false, bundle: true, platform: 'browser', format: 'iife', globalName: 'jenziApp',
      logLevel: 'silent', plugins: [{ name: 'standalone', setup(builder) {
        builder.onResolve({ filter: /.*/ }, () => ({ errors: [{ text: 'Use a self-contained handler.' }] }));
      } }],
    });
    return result.outputFiles[0].text;
  } catch {
    throw new ToolInputError({ message: 'Save a valid self-contained server handler without imports or require calls.' });
  }
}

type Source = (id: string, signal: AbortSignal) => Promise<WorkspaceSource>;
export async function prepareLocalServer(id: string, args: Record<string, unknown>, scope: AgentToolScope,
  readSource: Source, lanAddress: () => string | undefined, signal: AbortSignal) {
  const { entry, access = 'loopback' } = args;
  if (typeof entry !== 'string' || !entry.startsWith('server/') || !isProjectModule(entry) ||
      !/\.[jt]s$/.test(entry) || (access !== 'loopback' && access !== 'lan') || args.sessionId !== undefined) {
    throw new ToolInputError({ message: 'Start a saved server/*.ts or server/*.js handler on loopback or LAN.' });
  }
  const { files, revision } = await readSource(id, signal);
  if (!Object.hasOwn(files, entry)) throw new ToolInputError({ message: 'Save the server entry in this app first.' });
  const source = await compile(entry, files[entry]);
  signal.throwIfAborted();
  if (access === 'loopback') return { entry, source, host: '127.0.0.1' };
  const host = lanAddress();
  if (!privateAddress(host)) throw new ToolInputError({ message: 'Connect to a private local network before sharing.' });
  if (!scope.onConfirm) throw new ToolInputError({ message: 'Open the app chat to approve LAN access.' });
  const answer = await scope.onConfirm({
    title: 'Share this app server on your local network?',
    description: 'Devices on this LAN with the link can send and read data over HTTP while the app is open. Stop sharing in the app.',
    details: [{ label: 'Server entry', value: entry }, { label: 'Network address', value: host }],
    binding: { operation: 'workspace.local_server', appId: id, entry, host,
      revision: revision.revisionId, generation: revision.generation }, toolSignal: signal,
  });
  signal.throwIfAborted();
  if (answer !== 'confirm') throw new ToolInputError({ message: answer === 'deny' ? 'LAN sharing denied.' : 'LAN approval interrupted.' });
  const current = await readSource(id, signal);
  if (lanAddress() !== host || current.revision.generation !== revision.generation ||
      current.revision.revisionId !== revision.revisionId || current.files[entry] !== files[entry]) {
    throw new ToolInputError({ message: 'The app or network changed. Request a new LAN review.' });
  }
  return { entry, source, host };
}
