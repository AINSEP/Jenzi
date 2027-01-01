import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { createSkillsService } from '../src/index';

test('an uploaded skill keeps its disabled state after restart and disappears on removal', async ({ onTestFinished }) => {
  const dir = await mkdtemp(join(tmpdir(), 'workspace-'));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  const offline = vi.fn(async () => { throw new Error('Offline'); });
  const skills = await createSkillsService(dir, offline);
  const markdown = '---\nname: draft-notes\ndescription: Organize a draft into notes.\n---\nGroup notes by topic.\n';
  const files = [{ path: 'SKILL.md', contentBase64: Buffer.from(markdown).toString('base64') }];
  const { toolId } = await skills.install({ files });
  expect(await skills.list()).toMatchObject([{ name: 'draft-notes', enabled: true }]);
  await skills.setEnabled({ toolId, enabled: false });
  const reopened = await createSkillsService(dir, offline);
  expect(await reopened.list()).toMatchObject([{ toolId, enabled: false }]);
  await reopened.remove({ toolId });
  expect(await skills.list()).toEqual([]);
  expect(offline).not.toHaveBeenCalled();
});
