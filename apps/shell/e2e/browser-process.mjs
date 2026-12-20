import { once } from 'node:events';
import { startChromiumServer } from './chromium.mjs';

const disconnected = once(process, 'disconnect');
try {
  const server = await startChromiumServer({ headless: true });
  try {
    if (process.connected) process.send({ endpoint: server.wsEndpoint() });
    await disconnected;
  } finally {
    await server.close();
  }
} catch (error) {
  if (process.connected) process.send({ error: error.message });
  process.exitCode = 1;
}
