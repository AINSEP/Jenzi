import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { expoSkillMenu, formatRequiredGuides, jenziGuideExcerpt, ownerApprovalInstruction, requiredGuideReads } from '../server/agent-guidance.ts';

const ids = (platform?: string) => requiredGuideReads({ platform }).map(([plugin, skill]) => `${plugin}/${skill}`);

it('every app turn carries the Jenzi guide, the engineering router and its platform guide', () => {
  expect(ids('react')).toEqual(expect.arrayContaining(['how-jenzi-works/how-jenzi-works', 'software-engineering/software-engineering', 'react/react']));
  expect(ids('expo')).toEqual(expect.arrayContaining(['how-jenzi-works/how-jenzi-works', 'software-engineering/software-engineering', 'expo-rn/expo-rn', 'expo-rn/expo-project-structure']));
  expect(ids('linked')).toEqual(expect.arrayContaining(['react/react', 'expo-rn/expo-rn']));
});

it('keeps the React Orc-BASH guide out of an Expo-only turn', () => {
  expect(ids('expo')).not.toContain('react/frontend-react-orcbash');
  expect(ids('expo')).toEqual(expect.arrayContaining(['software-engineering/orc-bash', 'software-engineering/coding-foundations']));
  expect(ids('react')).toContain('react/frontend-react-orcbash');
  expect(ids('linked')).toContain('react/frontend-react-orcbash');
});

it('loads both native UI guides for phone edits and no additional guides during restricted repair', () => {
  const ui = ['expo-rn/expo-ui', 'expo-rn/expo-native-ui'];
  for (const platform of ['expo', 'linked']) expect(ids(platform)).toEqual(expect.arrayContaining(ui));
  expect(ids('mobile-ui')).toEqual(ui);
  for (const platform of ['react', 'vue', undefined]) {
    for (const skill of ui) expect(ids(platform)).not.toContain(skill);
  }
});

it('gives an app turn the Expo skill menu only for a phone app whose plugin is registered', () => {
  const toolIds = ['agent_plugin_expo_rn'];
  const expoSkills = ['expo-dev-client', 'eas-workflows'];
  expect(expoSkillMenu({ platform: 'expo', toolIds, expoSkills })).toContain('Available Expo skills: expo-dev-client, eas-workflows.');
  expect(expoSkillMenu({ platform: 'linked', toolIds, expoSkills })).toContain('Available Expo skills:');
  expect(expoSkillMenu({ platform: 'react', toolIds, expoSkills })).toBe('');
  expect(expoSkillMenu({ platform: 'expo', toolIds: [], expoSkills })).toBe('');
});

it('reads each guide once, even when two platforms share a skill', () => {
  const list = ids('linked');
  expect(new Set(list).size).toBe(list.length);
});

it('names a guide that could not load so the assistant cannot guess the layout', () => {
  const prompt = formatRequiredGuides({ loaded: [{ pluginId: 'react', skill: 'react', text: 'Use core/.' }], missing: [['software-engineering', 'software-engineering']] });
  expect(prompt).toContain('### react / react\nUse core/.');
  expect(prompt).toMatch(/could not be loaded.*software-engineering \/ software-engineering/);
  expect(formatRequiredGuides({ loaded: [], missing: [] })).toBe('');
});

it('keeps the creation excerpts inline without truncating the full guide on later turns', () => {
  const loaded = requiredGuideReads({ platform: 'linked' }).map(([pluginId, skill]) => ({
    pluginId, skill, text: '---\nname: fixture\n---\n# Guide\n\nKeep logic in core/.\n' + 'Details. '.repeat(2_000) + 'Last rule.',
  }));
  const creation = formatRequiredGuides({ loaded, missing: [['expo-rn', 'offline']], creating: true });
  expect(creation).toContain('Required guide excerpts');
  expect(creation).toContain('Keep logic in core/.');
  expect(creation).not.toContain('name: fixture');
  expect(creation).toContain('could not be loaded in this Jenzi install: expo-rn / offline');
  expect(creation.length).toBeLessThan(9_000);
  expect(formatRequiredGuides({ loaded, missing: [] })).toContain('Last rule.');
});

const guideFile = (path: string) => readFileSync(new URL(`../server/guides/how-jenzi-works/${path}`, import.meta.url), 'utf8');
const toolsSource = readFileSync(new URL('../server/project-tool-catalog.ts', import.meta.url), 'utf8');

it('no longer tells an older src/ app to keep its paths, and says how to move it onto core/', () => {
  for (const text of [toolsSource, guideFile('skills/how-jenzi-works/references/code.json')]) {
    expect(text).not.toMatch(/keep the paths (?:it|they) ha(?:s|ve)/i);
    expect(text).toMatch(/no core\//);
    expect(text).toMatch(/src\/rules\//);
  }
  expect(guideFile('skills/how-jenzi-works/SKILL.md')).toMatch(/Moving an older `src\/` app onto the faces layout[^\n]*never tell the owner to "restore"/);
});

it('teaches core/<feature>/hooks.ts, with no exception for a one-feature app', () => {
  const excerpt = jenziGuideExcerpt(guideFile('skills/how-jenzi-works/SKILL.md'));
  expect(excerpt).not.toMatch(/needs no feature folder/);
  expect(excerpt).toMatch(/an app's only one too, lives in `core\/<feature>\/`[^\n]*`hooks\.ts`/);
});

it('tells app chat how to hand off a saved local file', () => {
  const excerpt = jenziGuideExcerpt(guideFile('skills/how-jenzi-works/SKILL.md'));
  expect(excerpt).toMatch(/give its filename and the folder[^\n]+as plain text/);
});

it('requires a return path from native screens opened without navigation history', () => {
  const excerpt = jenziGuideExcerpt(guideFile('skills/how-jenzi-works/SKILL.md'));
  expect(excerpt).toMatch(/without navigation history[^\n]+fallback/);
  expect(excerpt).toMatch(/which screens and return paths[^\n]+unchecked/);
});

it('routes phone notification requests to package setup from the injected guide', () => {
  const excerpt = jenziGuideExcerpt(guideFile('skills/how-jenzi-works/SKILL.md'));
  expect(excerpt).toMatch(/in-app notifications.*@jini-ai\/rn-app-modules.*references\/phone\.json/i);
  const { inAppNotifications } = JSON.parse(guideFile('skills/how-jenzi-works/references/phone.json'));
  expect(inAppNotifications.setup).toContain('agent_plugin_expo_rn');
  expect(inAppNotifications.setup).toContain('https://www.npmjs.com/package/@jini-ai/rn-app-modules/v/0.1.1');
});

it('injects only the app kinds and routing table of the Jenzi guide, not its admin pages or pitfalls', () => {
  const skill = guideFile('skills/how-jenzi-works/SKILL.md');
  const excerpt = jenziGuideExcerpt(skill);
  expect(excerpt).toContain('**App kinds and Preview.**');
  expect(excerpt).toMatch(/shared rules in `core\/`/);
  expect(excerpt).toMatch(/\| Request \| Tool or page \|/);
  for (const dropped of ['## Pitfalls', '## Local access', '**Sidebar tabs.**', '**Administration.**']) expect(excerpt).not.toContain(dropped);
  expect(excerpt.length).toBeLessThan(skill.length * 0.6);
  expect(jenziGuideExcerpt('No known headings here.')).toBe('No known headings here.');
});

it('tells the assistant to change nothing before an asked-for approval, even the parts that have no card', () => {
  expect(ownerApprovalInstruction).toContain('If the owner asks to approve a change first and any part of it has no card, make no part of the change before they answer');
});
