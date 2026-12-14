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
