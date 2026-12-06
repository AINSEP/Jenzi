import { startShell } from './start.mjs';

try {
  const shell = await startShell();
  console.log(`Jenzi is running at ${shell.url} (PID ${process.pid})`);
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => { void shell.close(); });
} catch (error) {
  console.error(`Jenzi could not start. ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
}
