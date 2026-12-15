import { expect, test } from 'vitest';
import { fileDiff } from '../src/features/workspace/file-diff.ts';

test('a middle edit and a later insertion leave matching lines aligned, including duplicates', () => {
  const before = 'first\nold\nkeep\nkeep\nlast\n';
  const after = 'first\nnew\nkeep\nkeep\nextra\nlast\n';
  const result = fileDiff(before, after);
  expect(result.added).toBe(2);
  expect(result.removed).toBe(1);
  expect(result.rows.filter(row => row.changed).map(row => [row.left?.text, row.right?.text]))
    .toEqual([['old\n', 'new\n'], [undefined, 'extra\n']]);
  expect(result.rows.at(-1)).toMatchObject({ changed: false, left: { line: 5 }, right: { line: 6 } });
  expect(result.rows.map(row => row.left?.text).join('')).toBe(before);
  expect(result.rows.map(row => row.right?.text).join('')).toBe(after);
});

test('added files, removed files, blank lines and newline-only changes retain exact bytes', () => {
  expect(fileDiff(null, 'one\ntwo')).toMatchObject({ added: 2, removed: 0 });
  expect(fileDiff('one\ntwo', null)).toMatchObject({ added: 0, removed: 2 });
  const result = fileDiff('one\r\n\n', 'one\n\n');
  expect(result.rows.map(row => row.left?.text).join('')).toBe('one\r\n\n');
  expect(result).toMatchObject({ added: 1, removed: 1 });
  expect(fileDiff('last\n', 'last')).toMatchObject({ added: 1, removed: 1 });
});

test('large unchanged edges leave room to compare the middle without a quadratic allocation', () => {
  const prefix = 'keep\n'.repeat(1500);
  expect(fileDiff(prefix + 'old', prefix + 'new')).toMatchObject({ added: 1, removed: 1 });
  expect(fileDiff('old\n'.repeat(2000), 'new\n'.repeat(2000)).bounded).toBe(true);
});
