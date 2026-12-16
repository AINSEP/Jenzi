import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { engineToolCatalog } from '../server/project-tools/index.ts';

// Owner 12-14: asked inside an app chat to "delete 'my app'", the agent found no tool. apps.delete is lobby-only,
// so an app chat had no way to move the app to Trash. apps.trash is available in both chats and asks first.
test('apps.trash is offered in the Dashboard chat and in an app chat', () => {
  for (const workspace of [false, true]) {
    const entry = engineToolCatalog(workspace).find(({ tool }) => tool === 'apps.trash');
    assert.ok(entry, `apps.trash is missing from the ${workspace ? 'app' : 'Dashboard'} chat`);
    assert.deepEqual(entry.capability.inputSchema.required, ['id']);
    assert.match(entry.capability.description, /owner approval/i);
    assert.match(entry.capability.description, /Trash/);
  }
});

test('the Jenzi guide tells the agent to use apps.trash and the version moved with it', async () => {
  const guide = new URL('../server/guides/how-jenzi-works/', import.meta.url);
  const skill = await readFile(new URL('skills/how-jenzi-works/SKILL.md', guide), 'utf8');
  assert.match(skill, /`apps\.trash`[^\n]*approval/);
  // Later guide edits bump the version again, so check the pin matches the plugin rather than naming one version.
  const { version } = JSON.parse(await readFile(new URL('plugin.json', guide), 'utf8'));
  assert.match(await readFile(new URL('../server/agent-guidance.ts', import.meta.url), 'utf8'), new RegExp(`version: '${version.replaceAll('.', '\\.')}'`));
});
