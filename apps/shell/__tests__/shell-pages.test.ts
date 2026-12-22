import { expect, it } from 'vitest';
import { pagePaths, pageTitle } from '../src/shared/shell-pages.ts';

it('has no empty Templates route', () => {
  expect(Object.keys(pagePaths)).not.toContain('templates');
  expect(Object.values(pagePaths)).not.toContain('/templates');
});

it('titles the browser tab after the page, or after the app in its workspace', () => {
  const names = { navNames: { secrets: 'Secrets' }, appName: 'Chore Board', translate: (name: string) => name };
  expect(pageTitle('/secrets', names)).toBe('Secrets · Jenzi');
  expect(pageTitle('/workspace', names)).toBe('Chore Board · Jenzi');
  expect(pageTitle('/expo', names)).toBe('Expo · Jenzi');
});
