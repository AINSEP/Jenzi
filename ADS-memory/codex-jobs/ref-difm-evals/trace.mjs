import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { query } from './db.mjs';
import { causeLines, traceCauses } from './trace-causes.mjs';
import { codexEntries } from './tool-failures.mjs';

const discovery = /(?:^|[^a-z])(?:search_tools|describe_tool|search_commands|describe_command)(?:$|[^a-z])/i;
const noMatches = /no (?:matching )?(?:tools|commands) (?:found|matched)|"(?:tools|commands|matches|results|items)"\s*:\s*\[\s*\]/i;
const json = (x) => JSON.stringify(x, null, 2) ?? '';
const packed = (x) => JSON.stringify(x) ?? '';
const matches = (re, value) => re.test(typeof value === 'string' ? value : packed(value));
const relativeTime = (at, since) => `+${((at - since) / 1000).toFixed(2)}s`;
const block = (value) => {
  const text = typeof value === 'string' ? value : json(value);
  const fence = '`'.repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map(([ticks]) => ticks.length + 1)));
  return [fence, text, fence];
};

function decoded(value) {
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { return value; }
}

function redactTrace(redactData, value, exactSecrets) {
  // Engine buffers can contain a JSON object encoded as one or more text blocks.
  if (typeof value === 'string') {
    const parsed = decoded(value);
    if (parsed && typeof parsed === 'object') return redactTrace(redactData, parsed, exactSecrets);
  }
  if (Array.isArray(value)) return value.map((item) => redactTrace(redactData, item, exactSecrets));
  if (value && typeof value === 'object') {
    const fields = redactData(value, { exactSecrets, redactPii: true });
    return Object.fromEntries(Object.entries(fields).map(([key, field]) => [key,
      field === '[REDACTED:credential]' ? field : redactTrace(redactData, value[key] ?? field, exactSecrets)]));
  }
  const scrubbed = typeof value === 'string'
    ? value.replace(/(\bnonce=)[a-f0-9]{24,}/giu, '$1[REDACTED:nonce]')
    : value;
  return redactData(scrubbed, { exactSecrets, redactPii: true });
}

const categories = {
  a: ['Missing command or tool', 'Add the typed action or read command and register its route parity entry.'],
  b: ['Tool discovery miss', 'Add the user-facing query terms to the command description or registry search aliases.'],
  c: ['Confusing schema or error', 'Clarify the tool schema and return the rejected field, accepted values and next action.'],
  d: ['Missing page context', 'Expose the record ID, selection or latest revision in the context snapshot.'],
  e: ['Guidance gap', 'Document the workflow decision or record relationship in the relevant page reference.'],
  f: ['Engine or harness problem', 'Inspect the renderer, engine and bridge timeline and correct the failing integration.'],
};

function classification(call) {
  const { name, input, result } = call;
  const text = packed(result);
  if (/get_active_context|check_messages|broken pipe|ECONN|timed out|HTTP 404|approval was declined or expired/i.test(name + text)) return 'f';
  if (/read-only access to integrations/i.test(text)) return 'c';
  if (/no active |stale revision|page context|no current (?:page|record)/i.test(text)) return 'd';
  if (discovery.test(name + packed(input)) && noMatches.test(text)) return 'b';
  if (/unknown (?:command|tool)|no such (?:command|tool)|not registered/i.test(text)) return 'a';
  if (/required|invalid|expected|schema|argument|unsupported (?:input|value)/i.test(text)) return 'c';
  return 'e';
}

function gap(code, evidence) {
  let fix = categories[code][1];
  if (/check_messages|get_active_context/i.test(evidence)) {
    fix = 'In Jini, expose the scoped relay/context endpoint or omit it from discovery for this host.';
  } else if (/read-only access to integrations/i.test(evidence)) {
    fix = 'Report the active task-type restriction in calendar.context. Disable that type only in the fake Calendar write fixture.';
  } else if (/approval was declined or expired/i.test(evidence)) {
    fix = 'Distinguish a decline from expiry and have the harness answer the actual inline approval frame.';
  } else if (/textarea.jini-composer-input/i.test(evidence)) {
    fix = 'Reopen main Chat in the original conversation before a follow-up if a tool changed the visible route.';
  }
  return { code, category: categories[code][0], evidence, fix };
}

function addCalls(events, calls, run) {
  const pending = new Map();
  for (const { at, runId, data, event } of events) {
    if (event !== 'agent') continue;
    if (data.type === 'tool_use') {
      const name = data.bridgeCall?.name ?? data.name;
      const row = { run, runId, at, name, input: data.bridgeCall?.input ?? data.input };
      pending.set(runId + ':' + data.id, row);
      calls.push(row);
    }
    if (data.type === 'tool_result') {
      const row = pending.get(runId + ':' + data.toolUseId);
      if (!row) continue;
      row.ms = at - row.at;
      row.result = data.content;
      row.error = data.isError || ['failed', 'invalid', 'unknown', 'partial-failure'].includes(data.outcome);
    }
  }
}

async function addCodex({ dataDir, since, toCivil, calls, reasoning, safe }) {
  const pending = new Map();
  for await (const { timestamp, type, payload = {}, session } of codexEntries({ dataDir, since })) {
    if (type !== 'response_item') continue;
    const realAt = Date.parse(timestamp);
    const at = toCivil(realAt);
    if (payload.type === 'reasoning') {
      // Codex explicitly labels the publishable summary apart from its opaque/private content.
      for (const { text, type: itemType } of payload.summary ?? []) {
        if (itemType === 'summary_text' && typeof text === 'string') reasoning.push({ at, text: safe(text), source: 'Codex summary' });
      }
    }
    if (!payload.call_id) continue;
    const id = session + ':' + payload.call_id;
    if (!payload.type.endsWith('_call_output')) {
      const row = { run: 'Codex CLI', runId: session, at, name: payload.name ?? payload.type, input: safe(decoded(payload.arguments ?? payload.input)) };
      calls.push(row);
      pending.set(id, { row, realAt });
    } else {
      const previous = pending.get(id);
      if (!previous) continue;
      const { row } = previous;
      row.result = safe(decoded(payload.output));
      row.ms = realAt - previous.realAt;
      row.error = matches(/"isError"\s*:\s*true|Script failed|Process exited with code [1-9]/i, row.result);
    }
  }
}

export async function writeTrace({ directory, dataDir, since, engine, c, replies = [], drive, checks = [], error,
  realSince = drive?.realSince ?? since, toCivil = drive?.toCivil ?? ((stamp) => stamp) }) {
  const { redactData } = await import('@difm/contracts');
  const exact = [...(c.secrets ?? []), ...c.turns.flatMap(({ secret }) => [secret?.username, secret?.password].filter(Boolean))];
  const safe = (value) => redactTrace(redactData, value, exact);
  const content = await readFile(path.join(dataDir, 'eval-events.jsonl'), 'utf8').catch((e) => {
    if (e.code === 'ENOENT') return '';
    throw e;
  });
  const events = content.split('\n').filter(Boolean).map((line) => JSON.parse(line)).filter((e) => e.at >= since);
  const calls = [];
  const reasoning = [];
  addCalls(events, calls, 'App wire');
  // The host's thinking_delta is the engine's published thinking surface, never encrypted/internal data.
  let chunk;
  for (const { at, data } of events) {
    if (data.type === 'thinking_start') chunk = undefined;
    if (data.type === 'thinking_delta') {
      if (!chunk) { chunk = { at, text: '', source: 'Engine thinking stream' }; reasoning.push(chunk); }
      chunk.text += data.delta;
    } else if (data.type === 'text_delta') {
      chunk = undefined;
    }
  }
  if (engine === 'codex') await addCodex({ dataDir, since: realSince, toCivil, calls, reasoning, safe });
  const attempts = query({ dataDir, sql: 'SELECT at, tool, source, approval, outcome, duration_ms FROM tool_attempts WHERE at >= ? ORDER BY seq', params: [new Date(since).toISOString()] });
  calls.sort((a, b) => a.at - b.at);
  reasoning.sort((a, b) => a.at - b.at);

  const gaps = [];
  const seen = new Map();
  const firstGap = new Set();
  for (const [index, call] of calls.entries()) {
    const key = call.runId + ':' + call.name + ':' + packed(call.input);
    const first = seen.get(key);
    if (first) {
      const code = first.error ? classification(first) : discovery.test(call.name) ? 'b' : 'e';
      call.repeat = `Repeated #${first.index + 1}`;
      const repeatedWrite = /invoke|execute/.test(call.name);
      if (first.error || discovery.test(call.name) || repeatedWrite) {
        gaps.push(gap(code, `#${index + 1} ${call.name} repeats the arguments from #${first.index + 1}. Verify whether a state change required another call.`));
      }
    }
    if (!first) seen.set(key, { ...call, index });
    if (call.error || (discovery.test(call.name + packed(call.input)) && matches(noMatches, call.result))) {
      const label = `${call.name}: ${packed(safe(call.result)).slice(0, 300)}`;
      if (!firstGap.has(label)) {
        firstGap.add(label);
        gaps.push(gap(classification(call), `#${index + 1} ${label}`));
      }
    }
  }
  const failedCalls = new Set(calls.filter(({ error }) => error).flatMap(({ name, input }) => [name, input?.command]).filter(Boolean));
  for (const { tool, source, outcome, approval } of attempts) {
    if (['failed', 'invalid', 'partial-failure', 'unknown'].includes(outcome) && !failedCalls.has(tool)) {
      const code = approval === 'pending' || approval === 'expired' || source === 'native' ? 'f' : outcome === 'invalid' ? 'c' : 'e';
      gaps.push(gap(code, `Activity recorded ${tool} as ${outcome} (${approval}). The engine did not expose a paired error for that command.`));
    }
  }
  for (const check of checks.filter((item) => !item.pass)) {
    if (check.name === 'failed-tools' && gaps.length) continue;
    const code = /time|check error|no-secret/.test(check.name + ' ' + check.detail) ? 'f' : 'e';
    gaps.push(gap(code, `Outcome check ${check.name}: ${safe(check.detail).slice(0, 300)}`));
  }
  if (error) gaps.push(gap('f', safe(error)));
  if (!events.length) gaps.push(gap('f', 'No run events were captured. Check engine startup and the isolated eval host.'));

  const lines = [`# Trace · ${c.id} · ${engine}`, '', 'Times are elapsed from the first prompt. App-wire and CLI records may describe the same tool call.', '',
    '## Turns and visible routes', '', ...block(safe({ turnSeconds: drive?.turnTimes, routes: drive?.routes, approvals: drive?.approvals })), '',
    '## Tool calls', ''];
  for (const [i, call] of calls.entries()) {
    lines.push(`### ${i + 1}. ${call.name} · ${relativeTime(call.at, since)} · ${call.ms ?? '?'} ms · ${call.run}`, '',
      ...(call.repeat ? [call.repeat, ''] : []), ...block(safe(call.input)), '');
    if (call.error || discovery.test(call.name + packed(call.input))) {
      lines.push(call.error ? '**Error**' : '**Result**', '', ...block(safe(call.result)), '');
    }
  }
  const status = events.filter(({ event, data }) => event !== 'agent' || ['status', 'agent_plugins'].includes(data?.type))
    .map(({ at, event, data, runId }) => ({ time: relativeTime(at, since), runId, event, data: event === 'end' ? { status: data.status } : data }));
  lines.push('## Engine lifecycle', '', ...block(safe(status)), '', '## App command activity', '', ...block(safe(attempts)), '', '## Engine reasoning made visible', '');
  if (!reasoning.length) lines.push('The engine exposed no reasoning summary or thinking block for this run.', '');
  for (const item of reasoning) lines.push(`- ${relativeTime(item.at, since)} · ${item.source}`, '', ...block(safe(item.text)), '');
  lines.push('## Assistant responses', '');
  for (const [i, reply] of replies.entries()) lines.push(`### Turn ${i + 1}`, '', ...block(safe(reply)), '');
  if (!replies.length) lines.push('No saved assistant response.', '');
  lines.push('## Gap analysis', '', ...gapLines(gaps), '');
  const stored = await traceCauses({ dataDir, directory, text: lines.join('\n') });
  lines.push('## Stored error causes (local traces.db)', '', ...causeLines(stored, safe));
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const file = path.join(directory, 'trace.md');
  await writeFile(file, lines.join('\n'), { mode: 0o600 });
  return { file, gaps };
}

export function gapLines(gaps) {
  return gaps.length ? gaps.map(({ code, category, evidence, fix }) => `- **(${code}) ${category}.** ${evidence.replace(/\s+/g, ' ')} Proposed fix: ${fix}`) : ['No failures or repeated calls were detected.'];
}
