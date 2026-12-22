// jini-first: glue — which plain-http addresses count as this computer's local network; Jini's port asks the host.
import { isIP } from 'node:net';
import { isPrivateAddress } from '@jini-ai/platform/net';

/** An http URL whose host is a private-network IP address. Names are not accepted: nothing here resolves them, and
 * Jini's classifier calls every non-address private. */
export function isLanHttpUrl({ url }: { url: string }): boolean {
  if (!URL.canParse(url)) return false;
  const { protocol, hostname } = new URL(url);
  const address = hostname.replace(/^\[|\]$/g, '');
  return protocol === 'http:' && isIP(address) !== 0 && isPrivateAddress({ address });
}

/** Jini allows LAN http only when the address carries no credential; say that instead of "must use https". */
export function lanHttpUrlProblem({ url }: { url: string }): string | undefined {
  if (!isLanHttpUrl({ url })) return undefined;
  const { username, password, search, hash } = new URL(url);
  if (!username && !password && !search && !hash) return undefined;
  return 'A server on your local network can use http only without a password or token. Remove everything from "?" or "#" on, and any name before "@", or use https.';
}
