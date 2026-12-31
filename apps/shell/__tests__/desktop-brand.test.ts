import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { prepareDesktopBundle } from '../desktop-brand.mjs';

const commands = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', async importOriginal => ({
  ...await importOriginal<typeof import('node:child_process')>(),
  execFileSync: commands,
  spawnSync: () => ({ status: 1 }),
}));

it('sets the speech recognition purpose on the development bundle before launch', () => {
  const cache = mkdtempSync(join(tmpdir(), 'jenzi-brand-'));
  try {
    commands.mockImplementation((tool: string, args: string[]) => {
      if (tool.endsWith('/ditto')) {
        mkdirSync(join(args[1], 'Contents/Resources'), { recursive: true });
        mkdirSync(join(args[1], 'Contents/MacOS'));
        writeFileSync(join(args[1], 'Contents/MacOS/Electron'), '');
      }
    });
    const executable = join(cache, 'Electron.app/Contents/MacOS/Electron');
    prepareDesktopBundle({ executable, version: 'test', cache });
    expect(commands).toHaveBeenCalledWith('/usr/bin/plutil', [
      '-replace', 'NSSpeechRecognitionUsageDescription', '-string',
      expect.stringMatching(/Jenzi.*speech/i), expect.stringMatching(/Contents\/Info\.plist$/),
    ]);
  } finally {
    rmSync(cache, { recursive: true, force: true });
  }
});
