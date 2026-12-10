import type { Server } from 'node:net';

const defaultShell = 5410;
const defaultEnd = 5419;
type Role = 'linked web' | 'Board API' | 'Expo preview' | 'phone board' | 'Metro' | 'agent bridge' | 'CDP';
// Metro is pinned so the phone QR is the same exp://<lan-ip>:5418 each time, as `expo start --lan --port 5418` gives.
const ownerPorts: Partial<Record<Role, number>> = { 'linked web': 5412, 'Board API': 5414, Metro: 5418 };
const ownerReserved = new Set(Object.values(ownerPorts));

export function portInUse(error: unknown) {
  // Vite turns EADDRINUSE into a plain Error when strictPort is enabled.
  return error instanceof Error && ((error as NodeJS.ErrnoException).code === 'EADDRINUSE' || /^Port \d+ is already in use/.test(error.message));
}

export function listenTcp(server: Server, port: number, host: string) {
  return new Promise<void>((resolve, reject) => {
    const listening = () => { server.off('error', failed); resolve(); };
    const failed = (error: unknown) => {
      server.off('error', failed);
      server.off('listening', listening);
      reject(error);
    };
    server.once('error', failed);
    try { server.listen(port, host, listening); } catch (error) { failed(error); }
  });
}

/** Each service claims its slot before awaiting the bind, so concurrent starts cannot choose it. */
export function createPortPlan(shellPort = Number(process.env.JENZI_PORT ?? defaultShell), range = process.env.JENZI_PORT_RANGE) {
  const parsed = range === undefined ? undefined : /^(\d+)-(\d+)$/.exec(range);
  const first = parsed ? Number(parsed[1]) : defaultShell;
  const last = parsed ? Number(parsed[2]) : defaultEnd;
  if (range !== undefined && (!parsed || first < 1 || last > 65535 || first > last)) {
    throw new Error('JENZI_PORT_RANGE must be a start-end range from 1 to 65535.');
  }
  if (!Number.isInteger(shellPort) || shellPort < first || shellPort > last) {
    throw new Error(`JENZI_PORT must be between ${first} and ${last}.`);
  }
  const ownerDefaults = range === undefined && shellPort === defaultShell;
  const claims = new Map<symbol, number>();

  function claim(port: number) {
    const token = Symbol();
    claims.set(token, port);
    return () => { claims.delete(token); };
  }
  claim(shellPort);
  if (range === undefined && !ownerDefaults) claim(defaultShell);

  function* candidates(role: Role) {
    const pinned = ownerDefaults ? ownerPorts[role] : undefined;
    const available = (port: number) => !Array.from(claims.values()).includes(port)
      && (!ownerDefaults || !ownerReserved.has(port) || port === pinned);
    if (pinned !== undefined) {
      if (available(pinned)) yield pinned;
      return;
    }
    const legacyStart = range === undefined && role === 'Expo preview' ? 5413 : first;
    if (role === 'phone board' || role === 'Metro' || role === 'CDP') {
      for (let port = last; port >= first; port--) if (available(port)) yield port;
    } else {
      for (let port = legacyStart; port <= last; port++) if (available(port)) yield port;
      for (let port = first; port < legacyStart; port++) if (available(port)) yield port;
    }
  }

  function exhausted(role: Role) {
    return new Error(`No free port for ${role} in Jenzi range ${first}-${last}. Free a port or widen JENZI_PORT_RANGE.`);
  }

  async function bind<T>(role: Role, start: (port: number) => T | Promise<T>, exact?: number) {
    // The internal linked-preview host override can deliberately use the same port on two loopbacks.
    if (exact !== undefined && (!Number.isInteger(exact) || exact < first || exact > last)) throw exhausted(role);
    for (const port of exact === undefined ? candidates(role) : [exact]) {
      const release = claim(port);
      try {
        return { port, value: await start(port), release };
      } catch (error) {
        release();
        if (!portInUse(error)) throw error;
      }
    }
    throw exhausted(role);
  }

  const allowsExact = (port: number) => Number.isInteger(port) && port >= first && port <= last && port !== shellPort
    && !(range === undefined && port === defaultShell);
  return { shellPort, ownerDefaults, bind, candidates, claim, exhausted, allowsExact };
}

export type PortPlan = ReturnType<typeof createPortPlan>;
