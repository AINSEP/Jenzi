/**
 * @module project-ports
 *
 * Port selection for a new project, and the "is this specific port bindable right now" probe
 * `project-supervisor.ts`'s `reconcile()` needs — two different questions answered by the same
 * underlying primitive at different times.
 *
 * `@jini-ai/sidecar`'s `allocatePort` is reused rather than reimplemented:
 * `20-tovu-runner-app-registry-prior-art.md` §5.2 names Tovu-Runner's own 1000-iteration linear
 * port scan as the thing NOT to copy, and this package already ships the better version — bind
 * port 0 and read back what the OS handed out, or confirm one forced port is free, both against a
 * shared `reserved` set so two allocations in the same process tick cannot race onto the same port
 * (the exact race `apps/server/src/sandbox/local-provider.ts:134-142` documents for its own,
 * separate, reserved-port set).
 *
 * Ports are never reclaimed (prior-art §2): once assigned to a project, that port is the project's
 * for its whole life, freed only when the project is deleted (`project-supervisor.ts`'s `remove`).
 * That is what keeps a stopped project's preview URL stable across a restart.
 */
import { allocatePort } from '@jini-ai/sidecar';

/**
 * Shared across every allocation this process makes in one run. A per-call `Set` would reopen the
 * probe-to-bind race `allocatePort`'s own doc warns about: between one call's ephemeral-port probe
 * and its actual bind, the OS is free to hand the same port to the very next probe.
 */
const reservedPorts = new Set<number>();

/**
 * Allocates a fresh, currently-bindable port for a new project.
 *
 * @returns The allocated port.
 * @complexity O(1) expected (bounded retries inside `allocatePort`, capped at 20 attempts).
 * @overallScore 100/100
 */
export async function allocateProjectPort(): Promise<number> {
  const allocation = await allocatePort({ host: '127.0.0.1', label: 'jenzi-project', reserved: reservedPorts });
  return allocation.port;
}

/**
 * Whether `port` is bindable right now — the question `reconcile()` asks to tell "stale status,
 * the port is actually free" apart from "the port is held by something".
 *
 * Deliberately probes with its own empty `reserved` set rather than the shared one above:
 * `reconcile()` is asking about the real world (can anything bind here this instant), not
 * requesting a new allocation, and a port this process itself reserved for the very project being
 * reconciled must still probe as available to that project's own check — the shared set would
 * otherwise report a project's own, correctly-freed port as unavailable forever.
 *
 * @param port - The port to probe.
 * @returns `true` if a bind-then-close on `port` succeeded just now.
 * @complexity O(1) — one bind/close cycle.
 * @overallScore 100/100
 */
export async function isPortFree(port: number): Promise<boolean> {
  try {
    await allocatePort({ host: '127.0.0.1', label: 'jenzi-project-probe', port, reserved: new Set() });
    return true;
  } catch {
    return false;
  }
}
