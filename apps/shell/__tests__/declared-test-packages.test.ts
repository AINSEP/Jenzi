import { expect, it } from 'vitest';
import shell from '../package.json' with { type: 'json' };

it('declares the packages its browser tests load, so they do not depend on another package installing them', () => {
  // e2e/fixtures/agent-plugins/archive.mjs builds zips; e2e/appearance-2.test.mjs reads real font files.
  expect(Object.keys(shell.devDependencies)).toEqual(expect.arrayContaining(['jszip', 'katex']));
});
