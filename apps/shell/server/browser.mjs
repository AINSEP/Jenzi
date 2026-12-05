import { startShell } from './start.mjs';

const shell = await startShell();
console.log(`Jenzi is running at ${shell.url} (PID ${process.pid})`);
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => { void shell.close(); });
