import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { repairAction } from '../../apps/shell/e2e/fixtures/preview-repair.mjs';

export const runtimeSource = `const root = document.getElementById('root');
root.innerHTML = '<h1>Morning Notes</h1><button>Add note</button><output></output>';
root.querySelector('button').onclick = () => root.querySelector('output').textContent = 'Note saved';
throw new Error('Unexpected startup failure in Morning Notes');
`;

export const mobileSource = `import React, { useState } from 'react';
import { Button, View, Text, TextInput } from 'react-native';
export default function App() {
  const [draft, edit] = useState('');
  const [saved, save] = useState('');
  return <View style={{padding:60}}>
    <Text>Pocket Journal</Text><TextInput value={draft} onChangeText={edit} placeholder="New note"/>
    <Button title="Save" onPress={() => { save(draft); edit(''); }}/><Text>{saved}</Text>
  </View>;
}
`;

export async function oneRepair({ call, request, before, after, turns }) {
  const [{ input, runs }] = turns;
  assert.equal(input.id, before.id);
  assert.ok(input.previewRepair?.offer);
  assert.equal(runs.length, 1);
  const writes = runs[0].tools.filter(tool => tool.name === 'workspace.write_files');
  assert.equal(writes.length, 1);
  assert.ok(!writes[0].is_error);
  const history = await call('workspace.turns', { id: input.id });
  const repairs = history.filter(turn => turn.previewRepair);
  assert.equal(repairs.length, 1);
  const [repair] = repairs;
  assert.ok(repair.changes.length && !repair.untrackedNativeEdit);
  for (const change of repair.changes) {
    assert.ok(!change.unverified && !change.interleaved);
    assert.equal(change.before, before.files[change.path] ?? null);
    assert.equal(change.after, after.files[change.path] ?? null);
  }
  const replay = await request('agent.reply.start', { ...input, replyId: randomUUID() });
  assert.equal(replay.status, 400);
  assert.match(await replay.text(), /offer.*(stale|already been used|no longer current)/i);
}

export async function recoveredRuntime(page, frame, runtimeReports) {
  await frame.getByRole('heading', { name: 'Morning Notes', exact: true }).waitFor();
  await frame.getByRole('button', { name: 'Add note' }).click();
  await frame.getByText('Note saved', { exact: true }).waitFor();
  await page.waitForTimeout(1000);
  assert.deepEqual(runtimeReports, []);
  assert.equal(await repairAction(page).count(), 0);
}
