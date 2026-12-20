import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const targets = [
  ['apps/shell/server/api.ts', 'replyExecution'],
  ['apps/shell/server/start.mjs', 'startShell'],
] as const;

test('shell execution and startup stay within complexity 10', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'jenzi-shell-complexity-'));
  try {
    const config = join(scratch, 'oxlint.json');
    writeFileSync(config, JSON.stringify({ rules: { complexity: ['error', { max: 10 }] } }));
    const result = spawnSync(process.execPath, [
      join(root, 'node_modules', 'oxlint', 'bin', 'oxlint'), '--config', config, '--format', 'json', ...targets.map(([file]) => file),
    ], { cwd: root, encoding: 'utf8' });
    expect(result.error).toBeUndefined();
    expect([0, 1], result.stderr).toContain(result.status);
    const { diagnostics }: { diagnostics: { code: string; filename: string; message: string }[] } = JSON.parse(result.stdout);
    for (const [file, name] of targets) {
      expect(readFileSync(join(root, file), 'utf8')).toContain(`async function ${name}(`);
    }
    expect(diagnostics.filter(({ code, filename, message }) =>
      code === 'eslint(complexity)' && targets.some(([file, name]) =>
        filename === file && message.startsWith(`async function \`${name}\` has a complexity`)),
    ).map(({ message }) => message)).toEqual([]);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});
