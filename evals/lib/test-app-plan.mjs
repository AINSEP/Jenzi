import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const canonical = JSON.parse(readFileSync(new URL('../scenarios/test-app.json', import.meta.url), 'utf8'));
const steps = ['mockups', 'build', 'edit', 'web capture', 'phone face', 'QR and bundles', 'shared feature',
  'phone capture', 'diff and undo', 'trash and restore', 'web ZIP', 'fake GitHub', 'fake EAS', 'failed turn'];
export const rotation = index => ['antigravity', 'claude', 'codex'][index % 3];
export const digest = bytes => createHash('sha256').update(bytes).digest('hex');

export function checkPlan(plan, options) {
  assert.ok(!options.engine && !options.model && !options.headless, 'Test App uses one fixed headed engine rotation');
  assert.deepEqual(plan, canonical, 'Only the checked-in Test App fixture can use the simulated review');
  assert.equal(plan.cases.length, 1);
  assert.deepEqual(plan.cases[0].turns.map(turn => turn.step), [0, 1, 2, 3, 4, 6, 7, 8]);
}

export function checkNoGeneratedTests(files) {
  for (const [path, content] of Object.entries(files)) {
    if (/^__tests__\/(unit|integration|e2e)\/README\.md$/.test(path)) {
      assert.match(content, /^[^\r\n]+(?:\r?\n)?$/);
      continue;
    }
    assert.doesNotMatch(path, /(?:^|\/)(?:__tests__|tests?|e2e|specs?)(?:\/|$)|(?:^|[./_-])(?:test|spec)(?:[._-]|$)/i);
  }
}

export function checkPlanningTools(names) {
  assert.equal(names.filter(name => name === 'apps.create').length, 1);
  assert.equal(names.filter(name => name === 'design.board.create').length, 1);
  assert.equal(names.filter(name => name === 'design.screen.add').length, 2);
  assert.ok(!names.some(name => /^workspace\.(write_files|apply_starter|build)$/.test(name)));
  return names;
}

export function recordStep(result, step, id, evidence) {
  assert.ok(steps[step] && result.checked.length === step && evidence && id);
  if (step === 0) result.testAppId = id;
  assert.equal(result.testAppId, id);
  result.checked.push(steps[step]);
  result.evidence.push(step + ' · ' + steps[step] + ' · ' + evidence);
}

export function acknowledgeMockups({ app, board, source, captures }) {
  assert.equal(app.name, 'Test App');
  assert.equal(app.platform, 'react');
  assert.deepEqual(Object.keys(source.files), [], 'An app was built before mockup review');
  assert.equal(board.screens.length, 2);
  assert.ok(board.id && board.revision !== undefined && app.id && source.revision.revisionId);
  for (const [title, frame] of [['Orchard', 'desktop'], ['Harvest', 'phone']]) {
    assert.ok(board.screens.some(screen => screen.title === title && screen.frame === frame && screen.html.includes(title)));
  }
  assert.ok(captures.length === 2 && new Set(captures).size === 2 && captures.every(hash => /^[0-9a-f]{64}$/.test(hash)));
  return digest(JSON.stringify([app.id, board.id, board.revision, board.screens, source.revision.revisionId, captures]));
}

export function checkReview(review, input) {
  assert.equal(review, acknowledgeMockups(input), 'Review no longer matches the empty app and captured mockups');
}

export function verifySourcePush(id, source, github, outcome) {
  assert.ok(outcome.pushed && outcome.commitSha === github.commitSha);
  assert.deepEqual(github.unexpected, []);
  assert.equal(github.writeRoutes().filter(route => route === 'PATCH /git/refs/heads/main').length, 1);
  const prefix = 'jenzi-' + id + '/';
  const manifest = JSON.parse(github.files.get(prefix + 'jenzi-source.json'));
  assert.equal(manifest.revision, source.revision.revisionId);
  assert.equal(manifest.appId, id);
  for (const root of ['core/', 'mobile/', 'web/']) assert.ok(Object.keys(source.files).some(path => path.startsWith(root)));
  checkNoGeneratedTests(source.files);
  const expected = Object.keys(source.files).filter(path => path !== 'jenzi.json' && !path.startsWith('__tests__/'));
  const stored = [...github.files.keys()].filter(path => path.startsWith(prefix) && path !== prefix + 'jenzi-source.json');
  assert.ok(stored.every(path => Object.hasOwn(source.files, path.slice(prefix.length))));
  assert.deepEqual(stored.map(path => path.slice(prefix.length)).filter(path => !path.startsWith('__tests__/')).sort(), expected.sort());
  for (const [path, content] of Object.entries(source.files)) {
    if (path !== 'jenzi.json' && (!path.startsWith('__tests__/') || github.files.has(prefix + path))) assert.equal(github.files.get(prefix + path)?.toString(), content, path);
  }
}
