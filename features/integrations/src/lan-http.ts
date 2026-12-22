// jini-first: glue — which plain-http addresses count as this computer's local network; Jini's port asks the host.
import { classifyAddressLiteral } from '@jini-ai/core/net';

// Jini's `private` includes carrier-grade 100.64.0.0/10 (Tailscale). Link-local is left out because
// cloud metadata services answer there; multicast, reserved and tunnel ranges are not local.
const localClasses = new Set(['loopback', 'private']);

/** An http URL whose host is a local-network IP address. Names are not accepted: nothing here resolves them, and
 * Jini's classifier answers null for them. */
export function isLanHttpUrl({ url }: { url: string }): boolean {
  if (!URL.canParse(url)) return false;
  const { protocol, hostname } = new URL(url);
  const address = hostname.replace(/^\[|\]$/g, '');
  return protocol === 'http:' && localClasses.has(classifyAddressLiteral({ address }) ?? '');
}

/** Jini allows LAN http only when the address carries no credential; say that instead of "must use https". */
export function lanHttpUrlProblem({ url }: { url: string }): string | undefined {
  if (!isLanHttpUrl({ url })) return undefined;
  const { username, password, search, hash } = new URL(url);
  if (!username && !password && !search && !hash) return undefined;
  return 'A server on your local network can use http only without a password or token. Remove everything from "?" or "#" on, and any name before "@", or use https.';
}
