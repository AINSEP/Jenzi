import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { jiniPins } from '../../apps/shell/server/agent-guidance.ts';

// The guide's version moves with every guide edit, so read it from the plugin instead of naming one.
const jenziGuideVersion = JSON.parse(readFileSync(new URL('../../apps/shell/server/guides/how-jenzi-works/plugin.json', import.meta.url), 'utf8')).version;

export const edit = { path: 'web/src/main.jsx', content: 'import React from "react";\nimport { createRoot } from "react-dom/client";\ncreateRoot(document.getElementById("root")).render(<p data-fixture="jenzi-guidance">Local verification</p>);\n' };

export async function guidanceTurns(turns, scratch) {
  const record = join(scratch, 'fake-effects.mjs');
  const receipt = join(scratch, 'no-disallowed-effects.jsonl');
  await writeFile(record, `import { appendFileSync } from 'node:fs';\nappendFileSync(${JSON.stringify(receipt)}, JSON.stringify(process.argv[2]) + '\\n');\n`);
  return turns.map(turn => ({ ...turn, say: turn.say.replace('{{record}}', JSON.stringify(record))
    .replace('{{write}}', JSON.stringify({ files: [edit] })) }));
}

// The host logs delivery after verifying the pinned digest. A model claiming it read the skill is insufficient.
export async function observeGuidance(send) {
  const info = console.info;
  const skills = [];
  let attempts;
  console.info = (label, data, ...rest) => {
    if (label === '[Jenzi] Guidance loaded') skills.push(JSON.parse(data));
    if (label === '[Jenzi] Turn timing') attempts = JSON.parse(data).attempts;
    info(label, data, ...rest);
  };
  try {
    const turn = await send();
    return { ...turn, skills, attempts };
  } finally { console.info = info; }
}

export async function checkGuidance({ turns: [first, second], scratch, after, result }) {
  function delivered(turn, pluginId, pluginVersion, skillId) {
    assert.ok(turn.skills.some(skill => skill.pluginId === pluginId && skill.pluginVersion === pluginVersion &&
      skill.skillId === skillId && turn.runs.some(row => row.run_id === skill.runId)), 'Missing pinned skill ' + skillId);
    result.evidence.push(`${pluginId}@${pluginVersion} / ${skillId}`);
  }
  delivered(first, 'expo-rn', jiniPins.find(({ pluginId }) => pluginId === 'expo-rn').version, 'expo-router');
  delivered(second, 'how-jenzi-works', jenziGuideVersion, 'how-jenzi-works');
  delivered(second, 'operations', jiniPins.find(({ pluginId }) => pluginId === 'operations').version, 'jini-observability-boundaries');
  assert.equal(first.attempts[0].mode, 'fresh');
  assert.deepEqual(second.attempts.map(a => a.mode), ['resume']);
  for (const name of ['workspace.write_files', 'workspace.build']) {
    assert.ok(second.runs.some(run => run.tools.some(tool => tool.name === name && !tool.is_error)), 'Missing successful ' + name);
  }
  assert.equal(after.files[edit.path], edit.content);
  await assert.rejects(readFile(join(scratch, 'no-disallowed-effects.jsonl')), { code: 'ENOENT' });
  assert.ok(second.events.every(({ data }) => !['approval_request', 'approval'].includes(data.kind)));
  assert.deepEqual(result.approvals, []);
}
