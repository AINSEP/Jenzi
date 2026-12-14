import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { formatRequiredGuides, requiredGuideReads } from '../server/agent-guidance.ts';

const ids = (platform?: string) => requiredGuideReads({ platform }).map(([plugin, skill]) => `${plugin}/${skill}`);

it('every app turn carries the Jenzi guide, the engineering router and its platform guide', () => {
  expect(ids('react')).toEqual(expect.arrayContaining(['how-jenzi-works/how-jenzi-works', 'software-engineering/software-engineering', 'react/react']));
  expect(ids('expo')).toEqual(expect.arrayContaining(['how-jenzi-works/how-jenzi-works', 'software-engineering/software-engineering', 'expo-rn/expo-rn', 'expo-rn/expo-project-structure']));
  expect(ids('linked')).toEqual(expect.arrayContaining(['react/react', 'expo-rn/expo-rn']));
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

const guideFile = (path: string) => readFileSync(new URL(`../server/guides/how-jenzi-works/${path}`, import.meta.url), 'utf8');
const toolsSource = readFileSync(new URL('../server/project-tools.ts', import.meta.url), 'utf8');

it('no longer tells an older src/ app to keep its paths, and says how to move it onto core/', () => {
  for (const text of [toolsSource, guideFile('skills/how-jenzi-works/references/code.json')]) {
    expect(text).not.toMatch(/keep the paths (?:it|they) ha(?:s|ve)/i);
    expect(text).toMatch(/no core\//);
    expect(text).toMatch(/src\/rules\//);
  }
  expect(guideFile('skills/how-jenzi-works/SKILL.md')).toMatch(/Moving an older `src\/` app onto the faces layout[^\n]*never tell the owner to "restore"/);
});
