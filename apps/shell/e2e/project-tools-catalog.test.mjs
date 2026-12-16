import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { engineToolCatalog } from '../server/project-tools/index.ts';

// Taken from the single-file module before it was split by tool group. Every tool name
// and JSON input schema must stay identical, so a lost or copied entry fails here.
const before = {
  workspace: { tools: 100, sha256: '80e0758aeec21c9983c2be9733fb8d3cf0fe5e9abca0b0b09843d5a52dd8ef1e' },
  lobby: { tools: 98, sha256: '6616b97c4c7de3d9e16c1bd5016cc34bc833d8d916a438b4cc3e30632242e32d' },
};
const toolList = workspace => engineToolCatalog(workspace, true, true)
  .map(({ tool, capability }) => ({ name: tool, schema: capability.inputSchema }));

test('keeps the exported tool names and input schemas from before the split', () => {
  for (const [scope, workspace] of [['workspace', true], ['lobby', false]]) {
    const list = toolList(workspace);
    assert.equal(list.length, before[scope].tools);
    // Compare the JSON form so an undefined schema field and an absent one stay equal, as they were when the fixture was taken.
    assert.equal(createHash('sha256').update(JSON.stringify(list)).digest('hex'), before[scope].sha256);
  }
});
