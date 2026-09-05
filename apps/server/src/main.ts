/**
 * Zana's server host — Stage 1 of `12-server-reuse-plan.md` §6.
 *
 * Deliberately one call. `createLocalNodeDaemon` is the preset `@jini-ai/server` ships for exactly
 * this ("boot a running daemon process by implementing zero interfaces"), and the reuse plan's
 * headline finding is that Tovu never used it and hand-wrote 1,155 lines instead. Copying Tovu here
 * would inherit that. Product HTTP routes mount later through the `httpExtensions` seam, not by
 * growing this file.
 */
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

import { createLocalNodeDaemon } from '@jini-ai/server';

/** `CreateLocalNodeDaemonConfig.dataDir` requires the directory to already exist. */
const dataDir = process.env.ZANA_DATA_DIR ?? path.join(process.cwd(), '.zana-data');
await mkdir(dataDir, { recursive: true });

// 5273 = studio, 5373 = admin, 5473 = server. `0` asks the OS for any free port.
const port = Number(process.env.PORT ?? 5473);

const daemon = await createLocalNodeDaemon({ dataDir, packs: [], port });

console.log(`[zana-server] listening on ${daemon.url}`);
console.log(`[zana-server] dataDir ${dataDir}`);
console.log(`[zana-server] active features (${daemon.activeFeatures.length}): ${daemon.activeFeatures.join(', ')}`);

let stopping = false;
const stop = async (signal: string): Promise<void> => {
  if (stopping) return;
  stopping = true;
  console.log(`[zana-server] ${signal} — stopping`);
  await daemon.stop();
  process.exit(0);
};
process.on('SIGINT', () => void stop('SIGINT'));
process.on('SIGTERM', () => void stop('SIGTERM'));
