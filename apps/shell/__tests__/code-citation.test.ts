import { expect, test } from 'vitest';
import { codeCitationPath, lineSelection } from '../src/shared/shell-pages.ts';

test('Code deep links preserve the app, file and inclusive source range', () => {
  expect(codeCitationPath('a', { path: 'web/src/Player.jsx', start: 2, end: 3 }))
    .toBe('/workspace?app=a&tab=code&file=web%2Fsrc%2FPlayer.jsx&lines=2-3');
  const source = 'one\ntwo\nthree\nfour';
  const range = lineSelection(source, '2-3')!;
  expect(source.slice(range.from, range.to)).toBe('two\nthree');
  expect(lineSelection(source, '2-99')).toBeUndefined();
  expect(lineSelection(source, '0-1')).toBeUndefined();
  expect(lineSelection(source, '3-1')).toBeUndefined();
});
