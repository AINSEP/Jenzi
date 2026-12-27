// The long-lived stream-json protocol a current Claude Code speaks. Jini holds native deletes for their approval
// card only on this path, and refuses a turn it cannot start this way, so every stand-in turn goes through it.
// A stand-in's `--help` must list `--name --replay-user-messages` for Jini to use it.
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

// Without the live flags (an older shell under test) the same stand-in still serves one plain turn.
export async function* ownerTurns(args, session) {
  const emit = (payload) => console.log(JSON.stringify(payload));
  const live = args.includes('--replay-user-messages');
  let hostServers = {};
  // One process serves many turns, like the CLI, until the host closes stdin.
  for await (const line of createInterface({ input: process.stdin })) {
    const envelope = JSON.parse(line);
    const { type, request, request_id } = envelope;
    if (type === 'control_request') {
      // Jini also invokes stream-json for model discovery, without hooks. It is not an assistant turn.
      if (request.subtype === 'initialize' && !request.hooks) process.exit(0);
      if (request.subtype === 'mcp_set_servers') hostServers = request.servers;
      const response = request.subtype === 'mcp_status'
        ? { mcpServers: Object.keys(hostServers).map(name => ({ name, tools: [] })) }
        : { errors: {} };
      emit({ type: 'control_response', response: { subtype: 'success', request_id, response } });
      continue;
    }
    if (type !== 'user') continue;
    // The replay is how the CLI says which message the following output answers.
    if (live) emit({ ...envelope, session_id: session });
    // The live session receives its MCP servers over stdin instead of `--mcp-config`.
    yield { envelope, servers: { ...flagServers(args), ...hostServers } };
    if (!live) return;
  }
}

function flagServers(args) {
  const servers = {};
  for (const [index, flag] of args.entries()) {
    if (flag !== '--mcp-config') continue;
    for (const config of args.slice(index + 1)) {
      if (config.startsWith('-')) break;
      Object.assign(servers, JSON.parse(config.startsWith('{') ? config : readFileSync(config, 'utf8')).mcpServers);
    }
  }
  return servers;
}
