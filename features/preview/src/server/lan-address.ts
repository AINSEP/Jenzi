import { isIPv4 } from 'node:net';
import { networkInterfaces } from 'node:os';

export function privateAddress(host?: string): host is string {
  return !!host && isIPv4(host) && /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(host);
}

/** The computer's private Wi-Fi or Ethernet address, which the phone on the same network can reach. */
export function lanAddress() {
  const entries = Object.entries(networkInterfaces()).filter(([name]) => !/^(?:utun|tun|tap|awdl|llw|docker|veth|vmnet)/.test(name))
    .flatMap(([, values]) => values ?? []);
  return entries.find(entry => !entry.internal && entry.family === 'IPv4' && privateAddress(entry.address))?.address;
}
