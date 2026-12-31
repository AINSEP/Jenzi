import type { Server } from 'node:net';
import { createPreviewPortPicker, listenServer, PreviewPortExhaustedError } from '@jini-ai/devops/local-dev';

const defaultShell = 5410;
const defaultEnd = 5419;
type Role = 'member site' | 'linked web' | 'Board API' | 'phone board' | 'Metro' | 'agent bridge' | 'CDP' | 'local app server';
// Metro is pinned so the phone QR is the same exp://<lan-ip>:5418 each time, as `expo start --lan --port 5418` gives.
const ownerPorts: Partial<Record<Role, number>> = { 'linked web': 5412, 'Board API': 5414, Metro: 5418 };
const ownerReserved = new Set(Object.values(ownerPorts));

export class NoFreePort extends Error {}

export function portInUse(error: unknown) {
  // Vite turns EADDRINUSE into a plain Error when strictPort is enabled.
  return error instanceof Error && ((error as NodeJS.ErrnoException).code === 'EADDRINUSE' || /^Port \d+ is already in use/.test(error.message));
}

export async function listenTcp(server: Server, port: number, host: string) {
  await listenServer({ server, port }, { host });
}

/** Map Jenzi's service placement rules to the shared bind-and-stop picker. */
export function createPortPlan(shellPort = Number(process.env.JENZI_PORT ?? defaultShell), range = process.env.JENZI_PORT_RANGE, cdpPort?: number) {
  const parsed = range === undefined ? undefined : /^(\d+)-(\d+)$/.exec(range);
  const first = parsed ? Number(parsed[1]) : defaultShell;
  const last = parsed ? Number(parsed[2]) : defaultEnd;
  if (range !== undefined && (!parsed || first < 1 || last > 65535 || first > last)) {
    throw new Error('JENZI_PORT_RANGE must be a start-end range from 1 to 65535.');
  }
  if (!Number.isInteger(shellPort) || shellPort < first || shellPort > last) {
    throw new Error(`JENZI_PORT must be between ${first} and ${last}.`);
  }
  // The owner's plan is the default shell port and range, whether the range is left out or named (5410-5419).
  const ownerDefaults = first === defaultShell && last === defaultEnd && shellPort === defaultShell;
  const inRange = (port: number) => Number.isInteger(port) && port >= first && port <= last;
  const reservedPorts = [shellPort];
  if (range === undefined && !ownerDefaults) reservedPorts.push(defaultShell);
  if (cdpPort !== undefined && inRange(cdpPort)) reservedPorts.push(cdpPort);
  const picker = createPreviewPortPicker({ firstPort: first, lastPort: last }, { reservedPorts, isPortInUse: portInUse });
  const ascending = Array.from({ length: last - first + 1 }, (_, i) => first + i)
    .filter(port => !ownerDefaults || !ownerReserved.has(port));
  const descending = [...ascending].reverse();

  function candidates(role: Role) {
    const pinned = ownerDefaults ? ownerPorts[role] : undefined;
    if (pinned !== undefined) return [pinned];
    return role === 'phone board' || role === 'Metro' || role === 'CDP' ? descending : ascending;
  }

  function exhausted(role: Role) {
    return new NoFreePort(`No free port for ${role} in Jenzi range ${first}-${last}. Free a port or widen JENZI_PORT_RANGE.`);
  }

  async function bind<T>(role: Role, starter: { start: (port: number) => T | Promise<T>; stop: (value: T) => void | Promise<void> }, exactPort?: number) {
    // The internal linked-preview host override can deliberately use the same port on two loopbacks.
    if (exactPort !== undefined && !inRange(exactPort)) throw exhausted(role);
    try {
      return await picker.bind(starter, exactPort === undefined ? { ports: candidates(role) } : { exactPort });
    } catch (error) {
      if (error instanceof PreviewPortExhaustedError) throw exhausted(role);
      throw error;
    }
  }

  const allowsExact = (port: number) => inRange(port) && port !== shellPort
    && !(range === undefined && port === defaultShell);
  return { shellPort, ownerDefaults, bind, exhausted, allowsExact };
}

export type PortPlan = ReturnType<typeof createPortPlan>;
