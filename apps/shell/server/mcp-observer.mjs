import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { RUN_ID_ENV_VAR, serve } from '@jini-ai/mcp/bin';

const runId = process.env[RUN_ID_ENV_VAR];
const receipts = process.argv[2] ?? process.env.JENZI_MCP_RECEIPTS;
let marked = false;

// Observe the SDK's initialize response without changing Jini's tools or the wire bytes.
await serve({}, { stdout: new Writable({
  write(chunk, _encoding, done) {
    let initializeResponse = false;
    if (!marked && receipts && /^[\w-]+$/.test(runId ?? '')) {
      try { initializeResponse = typeof JSON.parse(chunk.toString()).result?.protocolVersion === 'string'; }
      catch { /* Not an initialization response. */ }
    }
    if (!initializeResponse || !receipts || !runId) return process.stdout.write(chunk, done);
    marked = true;
    // Record before forwarding so even a very short successful turn can see its receipt.
    void writeFile(join(receipts, runId), String(Date.now()), { mode: 0o600 })
      .catch(() => {}).then(() => process.stdout.write(chunk, done));
  },
}) });
