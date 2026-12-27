// The `codex app-server` protocol, for a stand-in written against `codex exec`. Jini holds native deletes for their
// approval card only on the live path, and refuses a turn it cannot start this way. Each owner turn runs the same
// stand-in once as `codex exec`, so its scripted behaviour (and what tests patch into it) is written only once.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';

const ITEM_TYPES = { agent_message: 'agentMessage', command_execution: 'commandExecution', file_change: 'fileChange',
  mcp_tool_call: 'mcpToolCall', web_search: 'webSearch' };
const SANDBOXES = { 'read-only': 'readOnly', 'workspace-write': 'workspaceWrite', 'danger-full-access': 'dangerFullAccess' };

export async function serveAppServer(args) {
  const launch = args.slice(1);
  const setting = key => launch.findLast(arg => arg.startsWith(key + '='))?.slice(key.length + 1).replaceAll('"', '');
  const send = frame => process.stdout.write(JSON.stringify(frame) + '\n');
  let threadId;
  let resumed = false;
  let turn;
  process.once('SIGTERM', () => { turn?.child.kill('SIGKILL'); process.kill(process.pid, 'SIGTERM'); });

  const openThread = (params, existing) => {
    threadId = existing ?? randomUUID();
    resumed = !!existing;
    return { thread: { id: threadId }, approvalPolicy: params.approvalPolicy ?? setting('approval_policy') ?? 'never',
      sandbox: { type: SANDBOXES[setting('sandbox_mode')] ?? 'workspaceWrite' } };
  };

  const startTurn = ({ input }) => {
    const id = randomUUID();
    const images = input.filter(part => part.type === 'localImage').flatMap(part => ['-i', part.path]);
    const child = spawn(process.execPath, [process.argv[1], 'exec', ...(resumed ? ['resume', threadId] : []),
      ...launch, ...images], { stdio: ['pipe', 'pipe', 'inherit'] });
    // A later turn on this thread continues it.
    resumed = true;
    const current = turn = { id, child };
    const notify = (method, params) => send({ method, params: { threadId, turnId: id, ...params } });
    const finish = (status, error) => {
      if (current.done) return;
      current.done = true;
      notify('turn/completed', { turn: { id, status, error } });
    };
    current.interrupt = () => { finish('interrupted'); child.kill(); };
    createInterface({ input: child.stdout }).on('line', line => {
      const event = JSON.parse(line);
      if (event.type === 'item.started' || event.type === 'item.completed') {
        const { type, exit_code: exitCode, aggregated_output: aggregatedOutput, ...item } = event.item;
        notify(event.type.replace('.', '/'), { item: { ...item, type: ITEM_TYPES[type] ?? type, exitCode, aggregatedOutput } });
      } else if (event.type === 'turn.completed') {
        const { input_tokens: inputTokens, output_tokens: outputTokens } = event.usage;
        const usage = { inputTokens, outputTokens };
        notify('thread/tokenUsage/updated', { tokenUsage: { last: usage, total: usage } });
        finish('completed');
      } else if (event.type === 'turn.failed') finish('failed', event.error);
    });
    child.on('close', code => finish(code ? 'failed' : 'completed', code ? { message: 'exit code ' + code } : undefined));
    child.stdin.end(input.filter(part => part.type === 'text').map(part => part.text).join('\n'));
    return { turn: { id } };
  };

  const answer = {
    initialize: () => ({ userAgent: 'codex-cli/0.172.0' }),
    'config/read': () => ({ config: {} }),
    'plugin/installed': () => ({ marketplaces: [] }),
    'thread/start': params => openThread(params),
    'thread/resume': params => openThread(params, params.threadId),
    'turn/start': startTurn,
    'turn/interrupt': () => ({}),
  };
  for await (const line of createInterface({ input: process.stdin })) {
    const { id, method, params } = JSON.parse(line);
    if (id === undefined || !method) continue;
    send({ id, result: answer[method]?.(params) ?? {} });
    if (method === 'turn/start') send({ method: 'turn/started', params: { threadId, turn: { id: turn.id } } });
    if (method === 'turn/interrupt') turn?.interrupt();
  }
  turn?.child.kill();
}
