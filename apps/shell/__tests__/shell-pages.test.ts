import { expect, it } from 'vitest';
import { pagePaths } from '../src/shared/shell-pages.ts';

it('has no empty Templates route', () => {
  expect(Object.keys(pagePaths)).not.toContain('templates');
  expect(Object.values(pagePaths)).not.toContain('/templates');
});
