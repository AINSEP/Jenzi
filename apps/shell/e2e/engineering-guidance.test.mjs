import assert from 'node:assert/strict';
import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { appendFile, copyFile, cp, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { startShell } from '../server/start.mjs';
import { needsApproval } from '../src/shared/engine-policy.ts';
import { engineToolCatalog } from '../server/project-tools.ts';
import { frontmatterField, jiniPins, platformGuidancePrompt } from '../server/agent-guidance.ts';
import { shellTools } from './shell-tools.mjs';
import { sandboxShell } from './sandbox-shell.mjs';
import { profileGuidance, unsealDirs } from './sealed-guidance.mjs';

const jiniPluginSource = dirname(dirname(createRequire(import.meta.url).resolve('@jini-ai/agent-plugins/react')));
const guideVersions = Object.fromEntries(jiniPins.map(({ pluginId, version }) => [pluginId, version]));
const defaultPlugins = ['software-engineering', 'react', 'expo-rn', 'database', 'operations', 'ai-engineering'];

async function startFixture(t, { badPayload } = {}) {
  const scratch = await mkdtemp(join(tmpdir(), 'jenzi-engineering-'));
  const profile = join(scratch, 'profile');
  const launchLog = join(scratch, 'launch.jsonl');
  const prior = { PORT: process.env.JENZI_PORT, DATA: process.env.JENZI_SHELL_DATA_DIR, PATH: process.env.PATH };
  let shell, isolated;
  t.after(async () => {
    await shell?.close();
    for (const [key, value] of Object.entries({ JENZI_PORT: prior.PORT, JENZI_SHELL_DATA_DIR: prior.DATA, PATH: prior.PATH })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    const hash = createHash('sha256').update(profile).digest('hex').slice(0, 24);
    await rm(join(homedir(), `.jenzi-agent-${hash}`), { recursive: true, force: true });
    // Jini deliberately freezes installed plugin trees. Unfreeze only directories in this test's scratch.
    await unsealDirs({ root: profileGuidance({ profile }) });
    try { await rm(scratch, { recursive: true, force: true }); }
    finally { isolated?.restore(); }
  });
  // Only the damaged-package cases substitute a private React folder. A missing folder must stay missing.
  const repoRoot = join(scratch, 'checkout');
  const source = join(scratch, 'fixture-react');
  await mkdir(repoRoot);
  if (badPayload === 'edited') {
    await cp(join(jiniPluginSource, 'react'), source, { recursive: true });
    await appendFile(join(source, 'skills', 'react', 'SKILL.md'), '\n\nEDITED-REACT-GUIDE\n');
  }
  isolated = await sandboxShell(scratch);
  const bin = join(scratch, 'bin');
  await mkdir(bin);
  const fixture = await readFile(new URL('./fixtures/plugin-claude.mjs', import.meta.url), 'utf8');
  await writeFile(join(bin, 'claude'), fixture.replace(/'__LAUNCH_LOG__'/, JSON.stringify(launchLog)), { mode: 0o700 });
  await copyFile(new URL('./fixtures/claude-live.mjs', import.meta.url), join(bin, 'claude-live.mjs'));
  process.env.PATH = `${bin}:${process.env.PATH}`;
  process.env.JENZI_PORT = process.env.JENZI_PLUGIN_TEST_PORT ?? prior.PORT ?? '5415';
  assert.ok(/^(?:54(?:1[5-9]|2[1-9])|551[0-9])$/.test(process.env.JENZI_PORT));
  process.env.JENZI_SHELL_DATA_DIR = profile;
  const guideDirectory = badPayload ? id => id === 'react' ? source : join(jiniPluginSource, id) : undefined;
  shell = await startShell({ repoRoot, guideDirectory });
  return { call: shellTools(shell).call, launchLog, profile };
}

test('scripted in-app task loads a pinned skill and classifies all five consequential effects', async t => {
  const { call, launchLog } = await startFixture(t);
  const reply = await call('agent.reply', { selection: { agentId: 'claude', model: 'claude-sonnet-fixture' },
    prompt: 'Fixture load engineering guidance', preferSubagents: false });
  assert.equal(reply.error, undefined);
  const rows = (await readFile(launchLog, 'utf8')).trim().split('\n').map(JSON.parse);
  const result = rows.find(x => x.skillResult)?.skillResult;
  const data = JSON.stringify(result);
  await t.test('the run bridge delivers the requested Expo skill', t => {
    assert.ok(result && !result.isError, `expected pinned expo-router tool result, received ${data?.slice(0, 550)}`);
    const envelope = result.structuredContent ?? JSON.parse(result.content[0].text);
    assert.equal(envelope.status, 'completed');
    assert.equal(envelope.output.skillName, 'expo-router');
    assert.equal(envelope.output.pluginVersion, guideVersions['expo-rn']);
    proveTool(t, 'agent_plugin_expo_rn', 'lobby');
  });
  for (const effect of ['publish', 'send', 'spend', 'delete']) {
    await t.test(`${effect} requires owner approval`, () => assert.equal(needsApproval([effect]), true, `${effect} is not classified as approval-required`));
  }
  assert.equal(needsApproval(['write']), false);
  assert.equal(needsApproval(['download']), false, 'A download has no card');
});

for (const [name, badPayload] of [
  ['all seven pinned tools register by default', undefined],
  ['an edited guide payload still loads, since guides are matched by name and version, not digest', 'edited'],
  ['a missing payload refuses only the affected pinned plugin', 'missing'],
]) {
  test(name, async t => {
    const { call, launchLog } = await startFixture(t, { badPayload });
    const reply = await call('agent.reply', { selection: { agentId: 'claude', model: 'claude-sonnet-fixture' },
      prompt: 'Fixture load pinned plugin roster', preferSubagents: false });
    assert.equal(reply.error, undefined);
    const results = new Map((await readFile(launchLog, 'utf8')).trim().split('\n').map(JSON.parse)
      .filter(row => row.pluginId).map(row => [row.pluginId, row.skillResult]));
    const installed = new Map((await call('agent_plugins.list', {})).map(row => [row.id, row]));
    for (const id of defaultPlugins) {
      const result = results.get(id);
      if (id === 'react' && badPayload === 'missing') {
        assert.match(JSON.stringify(result), /UNKNOWN_TOOL/, 'The refused plugin must not register a tool');
        assert.equal(installed.has(id), false, 'The refused payload must not be installed');
        continue;
      }
      assert.ok(result && !result.isError, `${id}: ${JSON.stringify(result)?.slice(0, 550)}`);
      const envelope = result.structuredContent ?? JSON.parse(result.content[0].text);
      assert.equal(envelope.status, 'completed', id);
      assert.equal(envelope.output.pluginVersion, guideVersions[id], id);
      if (id === 'react' && badPayload === 'edited') assert.match(envelope.output.guidance, /EDITED-REACT-GUIDE/);
      if (id === 'operations') assert.equal(envelope.output.skillName, 'jini-observability-boundaries');
      assert.equal(installed.get(id)?.enabled, true, id);
      proveTool(t, 'agent_plugin_' + id.replaceAll('-', '_'), 'lobby');
    }
    assert.equal(installed.get('design-taste')?.enabled, true, 'Design Taste is enabled at install');
    const designTaste = results.get('design-taste');
    assert.ok(designTaste && !designTaste.isError, 'Design Taste runs by default');
    proveTool(t, 'agent_plugin_design_taste', 'lobby');
  });
}

test('a UI turn can read all six pinned design skills through its in-app tool bridge', async t => {
  const { call, launchLog, profile } = await startFixture(t);
  const { id: appId } = await call('apps.create', { name: 'Design guidance test', platform: 'react' });
  const { id: threadId } = await call('chat.create', { appId });
  const reply = await call('agent.reply', { id: appId, threadId,
    selection: { agentId: 'claude', model: 'claude-sonnet-fixture' },
    prompt: 'Fixture load design guidance before you build a settings screen.' });
  assert.equal(reply.error, undefined);
  const rows = (await readFile(launchLog, 'utf8')).trim().split('\n').map(JSON.parse);
  const result = rows.find(x => x.skillResult)?.skillResult;
  assert.ok(result && !result.isError, `expected successful design skill tool call, received ${JSON.stringify(result)?.slice(0, 650)}`);
  const envelope = result.structuredContent ?? JSON.parse(result.content[0].text);
  assert.equal(envelope.status, 'completed');
  const payload = envelope.output;
  assert.equal(payload.pluginVersion, '0.7.2');
  assert.equal(payload.skillName, 'interface-design');
  assert.ok(payload.guidance.length > 100);
  assert.deepEqual([payload.skillName, ...payload.availableSkills].sort(), [
    'frontend-accessibility', 'gstack-design', 'interface-design', 'ui-ux-design', 'vercel-web-design-guidelines', 'web-compliance',
  ]);
  const installed = await readdir(join(profile, 'agent', 'guidance'), { recursive: true });
  assert.ok(installed.some(path => path.includes('ui-ux-design') && path.endsWith('/skills/interface-design/SKILL.md')));
  assert.ok(!installed.some(path => path.includes('ui-ux-design') && path.endsWith('/mcp.json')));
  proveTool(t, 'agent_plugin_ui_ux_design', 'workspace');
});

// Owner 12-14: an app-building turn carries its required guides in the system prompt (the Jenzi guide excerpt, the
// engineering router and the platform's structure skills), plus the Expo skill menu; reading them is not optional.
// Owner 12-10: one-off landing and tool rules live in the how-jenzi-works guide and tool descriptions, not in the chat prompt.
test('React web and Expo app turns carry their required guides and Orc-BASH structure guidance in the prompt', async t => {
  const { call, launchLog } = await startFixture(t);
  const pinned = (await readdir(join(jiniPluginSource, 'expo-rn', 'skills'), { withFileTypes: true }))
    .filter(row => row.isDirectory()).map(row => row.name).sort();
  assert.equal(platformGuidancePrompt({ platform: 'expo', toolIds: [], expoSkills: pinned }), '');
  const everywhere = ['how-jenzi-works / how-jenzi-works', 'software-engineering / software-engineering', 'software-engineering / orc-bash', 'software-engineering / coding-foundations'];
  const phoneUi = ['expo-rn / expo-ui', 'expo-rn / expo-native-ui'];
  const expected = {
    linked: { include: ['react / react', 'expo-rn / expo-rn', 'expo-rn / expo-project-structure', 'react / frontend-react-orcbash', ...everywhere, ...phoneUi], exclude: ['react / feature-slice-design'] },
    react: { include: ['react / react', 'react / frontend-react-orcbash', ...everywhere], exclude: ['expo-rn / expo-rn', 'react / feature-slice-design', ...phoneUi] },
    // An Expo-only app skips the React Orc-BASH guide (owner 12-14).
    expo: { include: ['expo-rn / expo-rn', 'expo-rn / expo-project-structure', ...everywhere, ...phoneUi], exclude: ['react / frontend-react-orcbash', 'react / feature-slice-design'] },
  };
  for (const [platform, { include, exclude }] of Object.entries(expected)) {
    const { id: appId } = await call('apps.create', { name: `Structure guidance ${platform}`, platform });
    const { id: threadId } = await call('chat.create', { appId });
    const before = (await readFile(launchLog, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).length;
    const selection = { agentId: 'claude', model: 'claude-sonnet-fixture' };
    const replyId = randomUUID();
    const prompt = 'Fixture load structure guidance before you build a task list.';
    const reply = await call('agent.reply', { id: appId, threadId, selection, replyId, message: prompt, prompt, preferSubagents: false });
    assert.equal(reply.error, undefined, platform);
    const rows = (await readFile(launchLog, 'utf8')).trim().split('\n').slice(before).map(JSON.parse);
    const launch = rows.find(row => row.args && row.prompt.includes(prompt));
    assert.ok(launch, `${platform}: no engine launch recorded`);
    // The overlay travels as a CLI flag or, without one, ahead of the user message.
    const overlay = JSON.stringify(launch.args) + launch.prompt;
    assert.match(overlay, /REQUIRED GUIDES, already loaded for this turn/, `${platform}: the required guides are not in the prompt`);
    assert.match(overlay, /Shared rules and logic go in core\/, never in a face\./, `${platform}: the core/ rule left the prompt`);
    assert.doesNotMatch(overlay, /could not be loaded/, `${platform}: a required guide failed to load`);
    for (const needle of include) assert.ok(overlay.includes(`### ${needle}\\n`), `${platform}: required guides omit ${needle}`);
    // A guide's own text may mention another skill; only a loaded guide heading counts as the prompt carrying it.
    for (const needle of exclude) assert.ok(!overlay.includes(`### ${needle}\\n`), `${platform}: the prompt carries ${needle}`);
    // Only the Jenzi guide's app kinds and routing table travel in the prompt; its pitfalls stay a tool read away.
    assert.match(overlay, /workspace\.check_code[\s\S]*current revision/);
    assert.match(overlay, /workspace\.run_tests[^\n]*It shows no approval card[^\n]*Never generate tests unless the owner explicitly requests them/);
    assert.match(overlay, /Excerpt of the Jenzi guide/, `${platform}: the Jenzi guide is not the excerpt`);
    assert.doesNotMatch(overlay, /## Pitfalls/, `${platform}: the whole Jenzi guide is in the prompt`);
    assert.doesNotMatch(overlay, /read its structure guidance:/, `${platform}: the prompt still asks to re-read guides it carries`);
    const menu = /Available Expo skills: ([a-z0-9, -]+)\./.exec(overlay)?.[1];
    if (platform === 'react') assert.equal(menu, undefined);
    else {
      assert.deepEqual(menu?.split(', '), pinned, `${platform}: the Expo skill menu is missing from the app turn`);
      const delivered = rows.filter(row => row.pluginId === 'expo-rn').map(({ skillResult }) => {
        assert.ok(!skillResult.isError);
        const envelope = skillResult.structuredContent ?? JSON.parse(skillResult.content[0].text);
        assert.equal(envelope.status, 'completed');
        assert.equal(envelope.output.pluginVersion, guideVersions['expo-rn']);
        assert.ok(envelope.output.guidance.length > 0);
        return envelope.output;
      });
      assert.deepEqual(delivered.map(row => row.skillName), [
        'expo-project-structure', 'expo-dev-client', 'eas-app-stores', 'eas-update-insights', 'eas-workflows',
      ]);
      assert.deepEqual([delivered[0].skillName, ...delivered[0].availableSkills].sort(), pinned);
    }
    assert.match(overlay, /Ask the owner before you post, send, spend, or delete/, `${platform}: the owner-approval rule left the prompt`);
    // Check the instruction actually injected into the CLI. A scripted tool call alone cannot prove the model saw this rule.
    const approvalStart = overlay.indexOf('Ask the owner before you post');
    const approvalEnd = overlay.indexOf('For Jenzi pages and tools, how to offer result links', approvalStart);
    assert.ok(approvalEnd > approvalStart, `${platform}: expected the Jenzi guide pointer after the approval policy`);
    const approval = overlay.slice(approvalStart, approvalEnd);
    assert.match(approval, /Proceed without asking for free local work.*starting an already-installed phone preview.*building/,
      `${platform}: free local work still needs a preliminary consent prompt`);
    // Owner rule 12-19: every delete asks first, batched on one card; no delete counts as free local work.
    assert.doesNotMatch(approval, /Proceed without asking[^.]*(?:remov|delet)/i, `${platform}: deletes must not be listed as free local work`);
    assert.match(approval, /Follow any approval card required by the tool\./, `${platform}: existing tool gates still apply`);
    assert.match(approval, /workspace\.add_package/, `${platform}: missing package tool guidance`);
    // Owner rule: package changes, agent settings and the Expo SDK download have no card.
    assert.match(approval, /packages, changing AI agent settings and downloading the Expo SDK have no card/,
      `${platform}: the prompt must say which actions have no card`);
    assert.match(approval, /(?:call|invoke|use)\b.{0,180}\b(?:directly|immediately|right away|straight away)/i,
      `${platform}: a tool with its own card must be called directly`);
    assert.match(approval, /card.{0,80}(?:question|asks? for approval|approval request)/i);
    assert.match(approval, /(?:do not|don't|don’t|never|without) (?:first )?ask(?:ing)?.{0,100}(?:text|chat|beforehand|first)/i,
      `${platform}: a second plain-text consent step still precedes the card`);
    assert.match(overlay, /how to offer result links/, `${platform}: the prompt must point to the Jenzi guide for result links`);
    // The injected guides now carry Expo Go and React notes on purpose, so only rules found in no guide are checked here.
    for (const oneOff of [/make apps\.open your last tool call/, /If you mix both/, /Use relative imports/]) {
      assert.doesNotMatch(overlay, oneOff, `${platform}: the one-off rule ${oneOff} is still in the chat prompt`);
    }
    for (const pluginId of ['react', 'expo-rn', 'software-engineering']) {
      const result = rows.find(row => row.pluginId === pluginId)?.skillResult;
      assert.ok(result && !result.isError, `${platform}/${pluginId}: ${JSON.stringify(result)?.slice(0, 550)}`);
      const { status, output } = result.structuredContent ?? JSON.parse(result.content[0].text);
      assert.equal(status, 'completed', pluginId);
      assert.equal(output.pluginVersion, guideVersions[pluginId], pluginId);
      assert.ok(output.guidance.length > 500, `${pluginId}: guidance is empty`);
    }
    // The follow-up requests no guide tools. Verify what actually reached the resumed engine before any tool read.
    const followUp = `Now edit the ${platform} task list.`;
    const next = await call('agent.reply', { id: appId, threadId, selection, previousReplyId: replyId, replyId: randomUUID(),
      message: followUp, prompt: followUp, preferSubagents: false });
    assert.equal(next.error, undefined, platform);
    const resumed = (await readFile(launchLog, 'utf8')).trim().split('\n').slice(before + rows.length).map(JSON.parse)
      .find(row => row.args && row.prompt.includes(followUp));
    assert.equal(resumed?.resume, launch.session, `${platform}: did not resume the same session`);
    const actual = JSON.stringify(resumed.args) + resumed.prompt;
    assert.doesNotMatch(actual, /could not be loaded/);
    for (const needle of include) assert.ok(actual.includes(`### ${needle}\\n`), `${platform}: resumed prompt omits ${needle}`);
    for (const needle of exclude) assert.ok(!actual.includes(`### ${needle}\\n`), `${platform}: resumed prompt carries ${needle}`);
    assert.match(actual, /Keep dependencies explicit/);
    if (platform !== 'react') for (const text of [overlay, actual]) {
      assert.match(text, /renders real native UI from React/);
      assert.match(text, /Before picking any UI component, check/);
    }
  }
});

test('adding a phone to a web app gets both Expo UI guides before the first edit and honors disable', async t => {
  const { call, launchLog } = await startFixture(t);
  const { id } = await call('apps.create', { name: 'First phone', platform: 'react' });
  async function promptFor(message) {
    const { id: threadId } = await call('chat.create', { appId: id });
    const reply = await call('agent.reply', { id, threadId, message, prompt: message,
      selection: { agentId: 'claude', model: 'claude-sonnet-fixture' }, replyId: randomUUID() });
    assert.equal(reply.error, undefined);
    const launch = (await readFile(launchLog, 'utf8')).trim().split('\n').map(JSON.parse)
      .find(row => row.args && row.prompt.includes(message));
    return launch.args.join(' ') + launch.prompt;
  }
  const first = await promptFor('Add a phone face to this web app.');
  assert.match(first, /renders real native UI from React/);
  assert.match(first, /Before picking any UI component, check/);
  assert.equal((await call('agent_plugins.disable', { id: 'expo-rn' })).enabled, false);
  const disabled = await promptFor('Plan the new mobile/src screen.');
  assert.match(disabled, /could not be loaded.*expo-rn \/ expo-ui, expo-rn \/ expo-native-ui/);
  assert.doesNotMatch(disabled, /Before picking any UI component, check|renders real native UI from React/);
});

// Owner 12-10: the rules that left the chat prompt must still reach the agent through the guide and the tools.
test('the Jenzi guide and tool descriptions carry the landing and tool rules moved out of the prompt', async () => {
  const guide = new URL('../server/guides/how-jenzi-works/', import.meta.url);
  assert.equal(JSON.parse(await readFile(new URL('plugin.json', guide), 'utf8')).version, '1.12.30');
  const skill = await readFile(new URL('skills/how-jenzi-works/SKILL.md', guide), 'utf8');
  assert.doesNotMatch(skill, /in Ship|Ship form|Build, Design, Preview/);
  const chat = await readFile(new URL('skills/how-jenzi-works/references/app-chat.json', guide), 'utf8');
  assert.match(JSON.parse(chat).tools['shipping.connect'], /Secrets/);
  assert.match(skill, /workspace\.check_code[\s\S]*current revision/);
  assert.match(skill, /workspace\.run_tests[\s\S]*no approval card/);
  assert.match(skill, /workspace\.phone_control[\s\S]*capture/);
  assert.match(skill, /workspace\.phone_qr.*without.*approval/);
  // Jini 12-10: until the playbook template ships, the guide is the playbook: how Jenzi works, a routing table, then pitfalls with causes.
  const sections = ['## How Jenzi works', '## Routing table', '## Pitfalls'].map(heading => skill.indexOf(`\n${heading}\n`));
  assert.ok(sections.every((at, n) => at > 0 && (!n || at > sections[n - 1])), 'The guide needs How Jenzi works, Routing table and Pitfalls sections, in that order');
  assert.match(skill.slice(sections[1], sections[2]), /\| Request \| Tool or page \|/, 'The routing table maps each request to a tool or page');
  assert.match(skill.slice(sections[1], sections[2]), /agent_plugin_github[\s\S]*push-code[\s\S]*github-pages[\s\S]*agent_plugin_cloudflare_pages/);
  const pitfalls = skill.slice(sections[2]).split('\n').filter(line => line.startsWith('- '));
  assert.ok(pitfalls.length >= 4, 'The guide lists its pitfalls');
  for (const line of pitfalls) assert.match(line, /Why: /, `Pitfall without its cause: ${line}`);
  assert.match(frontmatterField({ markdown: skill, key: 'description' }), /how to offer result links/);
  assert.match(skill, /offers a link in the calling chat\. The owner decides when to follow it/);
  const phone = JSON.parse(await readFile(new URL('skills/how-jenzi-works/references/phone.json', guide), 'utf8'));
  assert.match(phone.inAppNotifications.add, /Call workspace\.add_package.*Continue when it returns/i);
  assert.doesNotMatch(phone.inAppNotifications.add, /wait for approval/i);
  assert.match(phone.tools['workspace.android_phone'], /workspace\.phone_qr.*sessionId.*Wireless debugging.*Open in Expo Go/);
  assert.match(phone.tools['workspace.android_phone'], /brew install android-platform-tools.*iPhones.*Expo bridge/);
  assert.match(skill, /`apps\.open` call as the last tool step/);
  assert.match(skill, /`shell\.open_page`/);
  assert.match(skill, /\*\*Web\*\* \(react or vue\)/);
  assert.match(skill, /\*\*Mobile\*\* \(expo\)[^\n]*Preview is the phone QR code[^\n]*Expo Go/);
  assert.match(skill, /no web preview of a Mobile app/);
  assert.match(skill, /\*\*Both\*\* \(linked\)[^\n]*Web \| Phone/);
  assert.match(skill, /Expo page[^\n]*only for Mobile and Both/);
  // Spec web-mobile-both, slice 2: a Both app is core/ plus web/ and mobile/ faces, and the QR waits for both phone bundles.
  assert.match(skill, /`core\/`[^\n]*`web\/src`[^\n]*`mobile\/src`[^\n]*never imports react-dom, react-native or expo[^\n]*`core\/ports\.ts`/);
  assert.match(skill, /QR[^\n]*after the Android and iPhone bundles compile/);
  const catalog = new Map(engineToolCatalog(true).map(({ tool, capability }) => [tool, capability.description]));
  assert.match(skill, /apps\.add_face/);
  assert.match(skill, /apps\.move_feature.*source app unchanged/);
  assert.match(catalog.get('apps.move_feature'), /includeRevision:true/);
  assert.match(catalog.get('apps.add_face'), /missing web or mobile face/);
  assert.match(catalog.get('apps.open'), /Mobile[^.]*QR code[^.]*\. [^.]*Expo Go/);
  const write = catalog.get('workspace.write_files');
  for (const rule of [/workspace\.read first/, /relative imports/, /import React/, /Keep the app's platform/, /core\/<feature>\//]) {
    assert.match(write, rule, `workspace.write_files description lacks ${rule}`);
  }
});

test('an unavailable local guidance cache does not prevent an existing chat from continuing', async t => {
  const { call, profile, launchLog } = await startFixture(t);
  const { id: appId } = await call('apps.create', { name: 'Existing app with an optional guidance outage' });
  const { id } = await call('chat.create', { appId });
  const saved = { id: randomUUID(), role: 'user', content: 'Existing scratch conversation' };
  await call('chat.save', { appId, id, message: saved });
  const history = await call('chat.messages', { appId, id });
  const guidance = join(profile, 'agent', 'guidance');
  await mkdir(guidance, { recursive: true });
  // A file in place of the optional cache's workspace directory makes the local install unavailable.
  await rename(join(guidance, 'ws'), join(guidance, 'original-ws'));
  await writeFile(join(guidance, 'ws'), 'This unavailable guidance cache is not chat storage.');
  const reply = await call('agent.reply', { id: appId, threadId: id, selection: { agentId: 'claude', model: 'claude-sonnet-fixture' },
    prompt: 'Continue this existing scratch chat.', preferSubagents: false });
  assert.equal(reply.error, undefined, 'An optional plugin cache failure must not block chat');
  assert.equal((await readFile(launchLog, 'utf8')).trim().split('\n').map(JSON.parse).filter(row => row.session).length, 1);
  assert.deepEqual(await call('chat.messages', { appId, id }), history);
});

test('the Jenzi guide requires visual evidence and a way back on every phone screen', async () => {
  const guide = await readFile(new URL('../server/guides/how-jenzi-works/skills/how-jenzi-works/SKILL.md', import.meta.url), 'utf8');
  assert.match(guide, /Before calling a phone screen done, inspect it on a simulator or in a picture from a phone/);
  assert.match(guide, /Name which screens and return paths remain unchecked/);
  assert.match(guide, /Every non-home screen must have a reachable way back/);
});
