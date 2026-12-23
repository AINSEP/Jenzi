import assert from 'node:assert/strict';
import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { actionFixture, toolOutput } from './action-fixture.mjs';

const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
const skillsPath = '/api/admin/v1/workspaces/local/skills';
const toolId = 'skill_skills_round_a';
const markdown = '---\nname: skills-round-a\ndescription: Read the example before making a change.\n---\nRead references/example.md before making a change.\n';
const example = 'Round A bundled reference.\n';
const uploadFile = (path, text) => ({ path, contentBase64: Buffer.from(text).toString('base64') });
const files = [uploadFile('SKILL.md', markdown), uploadFile('references/example.md', example)];
const installed = { toolId, name: 'skills-round-a', description: 'Read the example before making a change.', enabled: true, source: 'uploaded' };

async function fixture(t, shellOptions = {}) {
  assert.ok(scratchRoot, 'Set JENZI_TEST_SCRATCH_ROOT to the Skills scratch directory');
  const repoRoot = join(scratchRoot, 'fixture-checkout');
  await mkdir(repoRoot, { recursive: true });
  const app = await actionFixture(t, { scratchRoot, sandbox: true, shellOptions: { repoRoot, ...shellOptions } });
  const request = (method, suffix = '', body) => fetch(app.url + skillsPath + suffix, {
    method, headers: { origin: app.url, 'sec-fetch-site': 'same-origin', accept: 'application/json',
      ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = async (status, method, suffix, body) => {
    const response = await request(method, suffix, body);
    assert.equal(response.status, status, method + ' skills' + (suffix ?? '') + ' should return ' + status);
    assert.match(response.headers.get('content-type') ?? '', /^application\/json/, method + ' skills must reach the API, not the SPA');
    return response.json();
  };
  const install = () => json(201, 'POST', '', { confirmed: true, files });
  const list = async () => (await json(200, 'GET')).skills;
  return { ...app, json, request, install, list };
}

test('Skills HTTP confirmed upload survives shell restart', { timeout: 120_000 }, async t => {
  const { install, list, restartShell } = await fixture(t);
  assert.deepEqual(await install(), { skill: installed });
  await restartShell();
  assert.deepEqual(await list(), [installed]);
});

test('Skills HTTP toggle persists and blocks disabled guidance', { timeout: 120_000 }, async t => {
  const { install, list, json, restartShell } = await fixture(t);
  await install();
  assert.equal((await json(200, 'GET', '/' + toolId + '/guidance')).guidance, markdown);
  assert.deepEqual(await json(200, 'PATCH', '/' + toolId, { enabled: false }), { updated: true });
  await restartShell();
  assert.deepEqual(await list(), [{ ...installed, enabled: false }]);
  assert.equal((await json(404, 'GET', '/' + toolId + '/guidance')).code, 'NOT_FOUND');
});

test('Skills HTTP removal deletes the saved row', { timeout: 120_000 }, async t => {
  const { install, list, json, restartShell } = await fixture(t);
  await install();
  assert.deepEqual(await json(200, 'DELETE', '/' + toolId), { removed: true });
  await restartShell();
  assert.deepEqual(await list(), []);
});

test('Skills HTTP unconfirmed and invalid uploads write nothing', { timeout: 120_000 }, async t => {
  const { json, list, profile } = await fixture(t);
  assert.equal((await json(400, 'POST', '', { files })).code, 'VALIDATION_ERROR');
  assert.equal((await json(400, 'POST', '', { confirmed: true, files: [uploadFile('SKILL.md', 'no frontmatter')] })).code, 'VALIDATION_ERROR');
  assert.deepEqual(await list(), []);
  const entries = await readdir(join(profile, 'skills')).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return [];
  });
  assert.deepEqual(entries, []);
});

const githubUrl = 'https://github.com/fixture/skill';
const commit = 'a'.repeat(40);
const blob = 'b'.repeat(40);
function githubFixture() {
  const calls = [];
  const skillFetch = async (url, { redirect }) => {
    assert.equal(redirect, 'error');
    calls.push(url);
    const base = 'https://api.github.com/repos/fixture/skill';
    if (url === base + '/commits/HEAD') return Response.json({ sha: commit });
    if (url === base + '/git/trees/' + commit + '?recursive=1') return Response.json({
      tree: [{ path: 'SKILL.md', mode: '100644', type: 'blob', size: Buffer.byteLength(markdown), sha: blob }],
    });
    if (url === base + '/git/blobs/' + blob) return Response.json({ encoding: 'base64', content: files[0].contentBase64 });
    assert.fail('Unexpected GitHub request ' + url);
  };
  return { calls, skillFetch };
}
const snap = (tab, name) => tab.screenshot({ path: join(scratchRoot, 'shots', name + '.png'), fullPage: true });
const sections = tab => tab.getByRole('complementary', { name: 'Skills sections', exact: true });
const addTab = tab => sections(tab).getByRole('button', { name: 'Add a skill', exact: true });
const skillRow = tab => tab.getByRole('listitem', { name: installed.name, exact: true });
const waitFor = locator => locator.waitFor({ timeout: 8000 });
const skillsHeading = tab => tab.getByRole('heading', { name: 'Skills', exact: true });

test('Skills validates GitHub URLs before review and recovers from a confirmed fetch failure without a stack', { timeout: 100_000 }, async t => {
  let calls = 0;
  const { page, list } = await fixture(t, { skillFetch: async () => { calls++; return new Response('missing', { status: 404 }); } });
  const tab = await page('/addons/skills', { waitUntil: 'commit' });
  await addTab(tab).click();
  const url = tab.getByLabel('GitHub URL', { exact: true });
  const install = tab.getByRole('button', { name: 'Add from GitHub', exact: true });
  const review = tab.getByRole('dialog', { name: 'Install skill', exact: true });
  const unsafe = /AdminApiError|responseError|\/@fs\/|\.vite\/deps|Reload skills before trying|\bat \w+ \(/i;
  for (const bad of ['not a url', 'https://github.com.invalid/owner/repo']) {
    await url.fill(bad);
    await install.click();
    await waitFor(tab.getByRole('alert').filter({ hasText: /GitHub URL/i }).or(review).first());
    assert.equal(await review.count(), 0, 'Bad input reached the owner confirmation');
    assert.equal(await url.inputValue(), bad);
    assert.doesNotMatch(await tab.locator('main').innerText(), unsafe);
    assert.equal(calls, 0);
  }
  await url.fill(githubUrl);
  await install.click();
  await waitFor(review);
  assert.equal(calls, 0);
  await review.getByRole('button', { name: 'Confirm install', exact: true }).click();
  await waitFor(tab.getByText(/GitHub could not fetch this skill.*404/i).first());
  const details = tab.getByText('Show details', { exact: true }).first();
  if (await details.isVisible()) await details.click();
  const copy = await tab.locator('body').innerText();
  assert.doesNotMatch(copy, unsafe);
  assert.match(copy, /check (?:the |your )?(?:repository|GitHub|URL)|correct (?:the |your )?URL/i);
  assert.ok(calls > 0);
  assert.deepEqual(await list(), []);
});

test('Skills UI uses the Tovu desktop inline strip above the GitHub field', { timeout: 120_000 }, async t => {
  const { page } = await fixture(t);
  const tab = await page('/addons/skills?tab=add', { waitUntil: 'commit' });
  await skillsHeading(tab).waitFor();
  const url = tab.getByLabel('GitHub URL', { exact: true });
  await url.waitFor();
  const [strip, field] = await Promise.all([sections(tab).boundingBox(), url.boundingBox()]);
  assert.ok(strip && field && strip.y + strip.height <= field.y && Math.abs(strip.x - field.x) <= 3,
    'Skills navigation must be a horizontal strip above the full-width install form');
  assert.ok(field.height >= 34, 'The GitHub field must use the shared admin input sizing');
});
test('Skills UI confirms or cancels a local install', { timeout: 120_000 }, async t => {
  const { page, list } = await fixture(t);
  const tab = await page('/addons/skills?tab=add', { waitUntil: 'commit' });
  await skillsHeading(tab).waitFor();
  await waitFor(tab.getByRole('button', { name: 'Upload files', exact: true }));
  await snap(tab, 'skills-add');
  const choose = () => tab.getByLabel('Choose skill files', { exact: true })
    .setInputFiles({ name: 'SKILL.md', mimeType: 'text/markdown', buffer: Buffer.from(markdown) });
  const dialog = tab.getByRole('dialog', { name: 'Install skill', exact: true });
  await choose();
  await waitFor(dialog);
  await snap(tab, 'skills-install-confirm');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  assert.deepEqual(await list(), []);
  await choose();
  await dialog.getByRole('button', { name: 'Confirm install', exact: true }).click();
  await waitFor(skillRow(tab));
  assert.deepEqual(await list(), [installed]);
  await snap(tab, 'skills-installed');
});

test('Skills UI installs a GitHub fixture only after confirmation', { timeout: 120_000 }, async t => {
  const github = githubFixture();
  const { page, list } = await fixture(t, { skillFetch: github.skillFetch });
  const tab = await page('/addons/skills', { waitUntil: 'commit' });
  await skillsHeading(tab).waitFor();
  await waitFor(addTab(tab));
  await waitFor(tab.getByText('No skills installed yet', { exact: true }));
  assert.equal(await tab.getByRole('button', { name: 'Add a skill', exact: true }).count(), 1);
  await addTab(tab).click();
  await tab.getByLabel('GitHub URL', { exact: true }).fill(githubUrl);
  await tab.getByRole('button', { name: 'Add from GitHub', exact: true }).click();
  const dialog = tab.getByRole('dialog', { name: 'Install skill', exact: true });
  await waitFor(dialog);
  assert.deepEqual(github.calls, []);
  assert.deepEqual(await list(), []);
  await dialog.getByRole('button', { name: 'Confirm install', exact: true }).click();
  await waitFor(skillRow(tab));
  assert.deepEqual((await list())[0].source, { githubUrl, commit });
  assert.equal(github.calls.length, 3);
});

test('Skills UI inspects files, toggles and confirms or cancels removal', { timeout: 120_000 }, async t => {
  const { install, page, list } = await fixture(t);
  await install();
  const tab = await page('/addons/skills', { waitUntil: 'commit' });
  await skillsHeading(tab).waitFor();
  const row = skillRow(tab);
  await waitFor(row);
  await row.getByRole('button', { name: /Inspect skill files/ }).click();
  const tree = tab.getByRole('tree', { name: 'Package files' });
  assert.ok(await tree.evaluate(node => node.classList.contains('jini-ui-file-tree')));
  const skill = tree.getByRole('treeitem', { name: 'SKILL.md', exact: true });
  await waitFor(skill);
  assert.equal(await skill.getAttribute('data-tree-path'), 'SKILL.md');
  const references = tree.getByRole('treeitem', { name: 'references', exact: true });
  await references.focus();
  await references.press('ArrowRight');
  const file = tree.getByRole('treeitem', { name: 'example.md', exact: true });
  await waitFor(file);
  assert.equal(await file.getAttribute('data-tree-path'), 'references/example.md');
  assert.match(await file.getAttribute('data-agent-element'), /-select$/);
  await file.focus();
  await file.press('Enter');
  const content = tab.locator('.jini-agent-plugin-source-content');
  await waitFor(content.getByText(example.trim(), { exact: true }));
  assert.equal(await content.getByRole('heading').textContent(), 'references/example.md');
  assert.equal(await file.getAttribute('aria-selected'), 'true');
  assert.equal(await tree.locator('[role="treeitem"][tabindex="0"]').count(), 1);
  await skill.click();
  await waitFor(content.getByText('Read references/example.md before making a change.', { exact: true }));
  assert.equal(await skill.getAttribute('aria-selected'), 'true');
  await snap(tab, 'skills-files');
  await tab.keyboard.press('Escape');
  const enabled = row.getByRole('switch');
  for (const checked of [false, true]) {
    await enabled.click();
    await waitFor(row.getByRole('switch', { checked }));
    assert.equal((await list())[0].enabled, checked);
  }
  const remove = row.getByRole('button', { name: 'Remove ' + installed.name });
  const dialog = tab.getByRole('dialog', { name: 'Remove skill' });
  await remove.click();
  await waitFor(dialog);
  await snap(tab, 'skills-remove-confirm');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  assert.deepEqual(await list(), [installed]);
  await remove.click();
  await dialog.getByRole('button', { name: 'Confirm remove', exact: true }).click();
  await row.waitFor({ state: 'detached' });
  assert.deepEqual(await list(), []);
});

test('Skills AI lists installed skills and inspects files', { timeout: 120_000 }, async t => {
  const { install, turn, list } = await fixture(t);
  await install();
  const steps = [{ toolId: 'skills.list', input: {}, read: true }, { toolId: 'skills.files', input: { toolId }, read: true }];
  const { results } = await turn(steps, undefined, { message: 'List installed skills and inspect the Round A files.' });
  assert.deepEqual(toolOutput(results[0], steps[0].toolId), [installed]);
  assert.ok(toolOutput(results[1], steps[1].toolId).files.some(file => file.relativePath === 'references/example.md'));
  proveTool(t, 'skills.list', 'lobby');
  proveTool(t, 'skills.files', 'lobby');
  assert.deepEqual(await list(), [installed]);
});

test('Skills AI install waits for owner approval before fetching', { timeout: 120_000 }, async t => {
  const github = githubFixture();
  const { turn, list } = await fixture(t, { skillFetch: github.skillFetch });
  const { results, approvals } = await turn([{ toolId: 'skills_install', input: { githubUrl } }], undefined, {
    message: 'Install the skill from this GitHub URL.',
    async onApproval() {
      assert.deepEqual(github.calls, []);
      assert.deepEqual(await list(), []);
      return 'approve';
    },
  });
  assert.equal(approvals, 1, 'The skill install must request owner approval');
  toolOutput(results[0], 'skills_install');
  assert.deepEqual((await list())[0].source, { githubUrl, commit });
  proveTool(t, 'skills_install', 'lobby');
});

test('Skills AI toggles persisted activation', { timeout: 120_000 }, async t => {
  const { install, turn, list } = await fixture(t);
  await install();
  for (const enabled of [false, true]) {
    const id = 'skills.set_enabled';
    const { results } = await turn([{ toolId: id, input: { toolId, enabled } }], undefined, { message: 'Change the Round A skill activation.' });
    toolOutput(results[0], id);
    assert.equal((await list())[0].enabled, enabled);
  }
  proveTool(t, 'skills.set_enabled', 'lobby');
});

test('Skills AI removal waits for the owner and honors denial', { timeout: 120_000 }, async t => {
  const { install, turn, list } = await fixture(t);
  await install();
  const id = 'skills.remove';
  for (const decision of ['deny', 'approve']) {
    const { results, approvals } = await turn([{ toolId: id, input: { toolId } }], undefined, {
      message: 'Remove the Round A skill.',
      async onApproval({ card, html }) {
        assert.equal(card.danger, true, 'A card that deletes files is marked as dangerous');
        assert.ok(html.includes(installed.name), 'The confirmation must show the skill name');
        assert.ok(!/>Tool ID</i.test(html), 'The confirmation must omit the internal tool ID row');
        assert.deepEqual(await list(), [installed]);
        return decision;
      },
    });
    assert.equal(approvals, 1, 'Skill removal must request owner approval');
    if (decision === 'approve') {
      toolOutput(results[0], id);
      assert.deepEqual(await list(), []);
    } else assert.deepEqual(await list(), [installed]);
  }
  proveTool(t, id, 'lobby');
});

test('Skills chat refreshes discovery and guidance on fresh and resumed turns', { timeout: 120_000 }, async t => {
  const { install, turn, json, profile } = await fixture(t);
  const threadId = randomUUID();
  let previousReplyId;
  const search = { toolId: 'search_tools', input: { query: toolId }, read: true };
  const guide = { toolId, input: {}, read: true };
  const reference = { toolId, input: { file: 'references/example.md' }, read: true };
  const searchHit = result => {
    assert.ok(!result.isError, JSON.stringify(result));
    const hits = JSON.parse(result.content.find(block => block.type === 'text').text);
    assert.ok(Array.isArray(hits), JSON.stringify(hits));
    return hits.some(hit => hit.id === toolId);
  };
  const command = 'Find the Round A skill and read its guidance and bundled reference.';
  const resumed = async steps => {
    const replyId = randomUUID();
    const value = await turn(steps, undefined, { message: command, threadId, replyId, previousReplyId });
    previousReplyId = replyId;
    return value;
  };
  const fresh = steps => turn(steps, undefined, { message: command, threadId: randomUUID(), replyId: randomUUID() });
  assert.equal(searchHit((await resumed([search])).results[0]), false);
  await install();
  const enabled = (await resumed([search, guide, reference])).results;
  assert.equal(searchHit(enabled[0]), true, 'Newly installed skill is missing from chat discovery');
  assert.equal(toolOutput(enabled[1], toolId).guidance, markdown);
  assert.equal(toolOutput(enabled[2], toolId).guidance, example);

  // An activation change in the same turn must revoke the ID captured at run start.
  const revoke = { toolId: 'skills.set_enabled', input: { toolId, enabled: false } };
  const sameTurn = (await resumed([search, revoke, guide])).results;
  assert.equal(searchHit(sameTurn[0]), true);
  toolOutput(sameTurn[1], revoke.toolId);
  assert.doesNotMatch(JSON.stringify(sameTurn[2]), /Read references\/example\.md/);
  for (const next of [resumed, fresh]) {
    const results = (await next([search, guide])).results;
    assert.equal(searchHit(results[0]), false);
    assert.doesNotMatch(JSON.stringify(results[1]), /Read references\/example\.md/);
    if (!results[1].isError) {
      const payload = results[1].structuredContent ?? JSON.parse(results[1].content[0].text);
      assert.notEqual(payload.status, 'completed', 'A stale skill ID still ran');
    }
  }
  const launches = (await readFile(join(dirname(profile), 'launches.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  assert.ok(launches.some(row => row.resume), 'Expected a real CLI resume in the chat session');
  await json(200, 'PATCH', '/' + toolId, { enabled: true });
  const restored = (await resumed([search, guide])).results;
  assert.equal(searchHit(restored[0]), true);
  assert.equal(toolOutput(restored[1], toolId).guidance, markdown);
  await json(200, 'DELETE', '/' + toolId);
  assert.equal(searchHit((await resumed([search])).results[0]), false);
});
