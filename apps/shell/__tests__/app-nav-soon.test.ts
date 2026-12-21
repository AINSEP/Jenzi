import { expect, it } from 'vitest';
import { appSections } from '../src/composition/app-nav/hooks.ts';
import type { AppSummary } from '../src/shared/contracts.ts';

const app = (platform: AppSummary['platform']) => ({ id: 'a1', name: 'Chore Board', platform }) as AppSummary;
const adminRows = (summary: AppSummary) => appSections(summary, '/workspace', new URLSearchParams())
  .filter(section => section.admin).map(({ label, soon }) => [label, soon]);

const rowsMarked = (soon: boolean) => ['People', 'Content', 'Database', 'App settings'].map(label => [label, soon]);

it.each([
  ['React', app('react')],
  ['Web and Mobile', { ...app('expo'), faces: { web: true, mobile: true } }],
] as const)('leaves the working app admin rows untagged for a %s app', (_kind, summary) => {
  expect(adminRows(summary)).toEqual(rowsMarked(false));
});

it.each(['vue', 'linked', 'expo'] as const)('marks every app admin row Soon for a %s app', platform => {
  expect(adminRows(app(platform))).toEqual(rowsMarked(true));
});

it('keeps the non-admin rows free of the Soon tag', () => {
  const rows = appSections(app('react'), '/workspace', new URLSearchParams()).filter(section => !section.admin);
  expect(rows.every(section => !section.soon)).toBe(true);
});
