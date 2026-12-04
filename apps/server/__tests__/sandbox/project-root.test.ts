/**
 * The containment check is the only thing standing between an LLM-authored path and the rest of
 * the user's disk, so its boundary cases are pinned rather than assumed.
 */
import path from 'node:path';

import { SandboxOperationError } from '@jini-ai/sandbox/core';
import { describe, expect, it } from 'vitest';

import { isExcludedPath, resolveInsideRoot, toRelativePosixPath } from '../../src/sandbox/project-root.ts';

const ROOT = path.resolve('/tmp/jenzi-sandbox-root');

describe('resolveInsideRoot', () => {
  it('resolves an ordinary nested path', () => {
    expect(resolveInsideRoot(ROOT, 'src/App.jsx')).toBe(path.join(ROOT, 'src/App.jsx'));
  });

  it('resolves the project root itself', () => {
    expect(resolveInsideRoot(ROOT, '.')).toBe(ROOT);
  });

  it('rejects traversal out of the root', () => {
    expect(() => resolveInsideRoot(ROOT, '../../.ssh/authorized_keys')).toThrow(
      SandboxOperationError,
    );
  });

  it('rejects an absolute path outside the root', () => {
    expect(() => resolveInsideRoot(ROOT, '/etc/passwd')).toThrow(SandboxOperationError);
  });

  it('rejects traversal that re-enters a sibling with the same prefix', () => {
    // `/tmp/jenzi-sandbox-root-other` starts with the root string but is a different directory —
    // the reason the check compares against `root + sep` rather than using `startsWith(root)`.
    expect(() => resolveInsideRoot(ROOT, '../jenzi-sandbox-root-other/x')).toThrow(
      SandboxOperationError,
    );
  });

  it('categorizes a refusal as permission-denied, not unknown', () => {
    try {
      resolveInsideRoot(ROOT, '../escape');
      expect.unreachable('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(SandboxOperationError);
      expect((error as SandboxOperationError).category).toBe('permission-denied');
    }
  });

  it('allows traversal that stays inside the root', () => {
    expect(resolveInsideRoot(ROOT, 'src/../index.html')).toBe(path.join(ROOT, 'index.html'));
  });
});

describe('isExcludedPath', () => {
  it.each(['node_modules/react/index.js', '.git/config', 'dist/app.js', 'src/../build/x', 'a/.next/b'])(
    'excludes %s',
    (candidate) => {
      expect(isExcludedPath(candidate)).toBe(true);
    },
  );

  it.each(['src/App.jsx', 'package.json', 'src/components/node_modules_helper.ts'])(
    'keeps %s',
    (candidate) => {
      expect(isExcludedPath(candidate)).toBe(false);
    },
  );
});

describe('toRelativePosixPath', () => {
  it('produces forward-slash paths relative to the root', () => {
    expect(toRelativePosixPath(ROOT, path.join(ROOT, 'src', 'App.jsx'))).toBe('src/App.jsx');
  });
});
