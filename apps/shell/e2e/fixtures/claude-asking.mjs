#!/usr/bin/env node
// A Claude-compatible engine whose live session asks its host before each MCP call, as the real CLI does.
// It calls no model and runs no tool: it reports the host's verdict as its reply.
import { createInterface } from 'node:readline';

const args = process.argv.slice(2);
if (args.includes('--version')) { console.log('2.1.100 (Claude Code)'); process.exit(); }
if (args.includes('--help')) { console.log('--add-dir --model --effort --mcp-config --name --replay-user-messages'); process.exit(); }
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true })); process.exit(); }
if (!args.includes('--output-format')) process.exit();

const session = 'asking-session';
const emit = frame => console.log(JSON.stringify(frame));
const finish = text => {
  emit({ type: 'assistant', session_id: session, message: { id: 'answer', role: 'assistant', model: 'claude-sonnet-fixture',
    stop_reason: 'end_turn', content: [{ type: 'text', text }], usage: { input_tokens: 1, output_tokens: 1 } } });
  emit({ type: 'result', subtype: 'success', is_error: false, session_id: session, result: text });
};
const waiting = new Map();
const ask = (name, tool_name = 'mcp__mail__' + name, tool_input = {}) => new Promise(resolve => {
  waiting.set(name, resolve);
  emit({ type: 'control_request', request_id: name, request: { subtype: 'hook_callback', callback_id: 'owner-turn',
    tool_use_id: name, input: { hook_event_name: 'PreToolUse', tool_name, tool_input } } });
});
async function answerTurn() {
  const verdicts = [];
  for (const call of [['list_messages'], ['send_message'], ['shell_delete', 'Bash', { command: 'rm -rf "$BUILD_DIR"' }]]) {
    const reply = await ask(...call);
    verdicts.push(call[0] + '=' + (reply.hookSpecificOutput?.permissionDecision ?? 'allow'));
  }
  finish(verdicts.join(' '));
}

createInterface({ input: process.stdin }).on('line', line => {
  const frame = JSON.parse(line);
  if (frame.type === 'control_response') return waiting.get(frame.response.request_id)?.(frame.response.response);
  if (frame.type === 'control_request') {
    // Model discovery sends initialize with no hook. It is not a turn.
    if (frame.request.subtype === 'initialize' && !frame.request.hooks) process.exit(0);
    const response = frame.request.subtype === 'mcp_status'
      ? { mcpServers: [{ name: 'mail', tools: [{ name: 'list_messages' }, { name: 'send_message' }] }] } : {};
    return emit({ type: 'control_response', response: { subtype: 'success', request_id: frame.request_id, response } });
  }
  if (frame.type !== 'user') return;
  // A one-shot launch has no host listening for questions.
  if (!args.includes('--replay-user-messages')) return finish('one-shot launch: this run cannot ask');
  emit({ type: 'system', subtype: 'init', session_id: session });
  // The host keeps every tool shut until the engine replays the owner's message.
  emit({ ...frame, session_id: session });
  void answerTurn();
}).on('close', () => process.exit());
