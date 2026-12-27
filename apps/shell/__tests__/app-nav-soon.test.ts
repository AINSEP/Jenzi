import { expect, it } from 'vitest';
import { appSections } from '../src/composition/app-nav/hooks.ts';
import type { AppSummary } from '../src/shared/contracts.ts';

const app = (platform: AppSummary['platform']) => ({ id: 'a1', name: 'Chore Board', platform }) as AppSummary;
const adminRows = (summary: AppSummary) => appSections(summary, '/workspace', new URLSearchParams())
  .filter(section => section.admin).map(({ label, soon }) => [label, soon]);

it('marks the unfinished app admin rows Soon for a linked app', () => {
  expect(adminRows(app('linked'))).toEqual([['Media', undefined], ['People', true], ['Content', true], ['Database', true], ['App settings', false]]);
});

it.each(['react', 'vue', 'expo'] as const)('shows no Soon tag on a managed %s app, whose local Admin works', platform => {
  expect(adminRows(app(platform))).toEqual([['Media', undefined], ['People', false], ['Content', false], ['Database', false], ['App settings', false]]);
});

it('keeps the non-admin rows free of the Soon tag', () => {
  const rows = appSections(app('react'), '/workspace', new URLSearchParams()).filter(section => !section.admin);
  expect(rows.every(section => !section.soon)).toBe(true);
});
