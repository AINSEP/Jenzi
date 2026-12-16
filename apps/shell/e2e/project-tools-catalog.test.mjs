import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { engineToolCatalog } from '../server/project-tools/index.ts';

// The fixture was taken from the single-file module before it was split by tool group.
// Every tool name and JSON input schema must stay byte-identical.
const snapshot = JSON.parse(readFileSync(new URL('./fixtures/project-tools-catalog.json', import.meta.url), 'utf8'));
const toolList = workspace => engineToolCatalog(workspace, true, true)
  .map(({ tool, capability }) => ({ name: tool, schema: capability.inputSchema }));

test('keeps the exported tool names and input schemas from before the split', () => {
  const actual = { workspace: toolList(true), lobby: toolList(false) };
  // Compare the JSON form so an undefined schema field and an absent one stay equal, as they were when the fixture was taken.
  assert.deepEqual(JSON.parse(JSON.stringify(actual)), snapshot);
});
