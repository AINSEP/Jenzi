import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

test('phone probe emits runtime modules and omits Expo MCP tooling', () => {
  const dir = mkdtempSync(join(tmpdir(), 'phone-qa-'));
  try {
    const manifest = join(dir, 'package.json');
    const out = join(dir, 'modules.generated.ts');
    writeFileSync(manifest, JSON.stringify({ dependencies: { expo: '*', 'expo-mcp': '*', '@react-native-community/viewpager': '*' } }));
    execFileSync(process.execPath, [
      fileURLToPath(new URL('./gen-modules.mts', import.meta.url)), '--package', manifest, '--out', out,
    ]);
    const generated = readFileSync(out, 'utf8');
    assert.match(generated, /require\("expo"\)/);
    assert.doesNotMatch(generated, /expo-mcp/);
    assert.doesNotMatch(generated, /community\/viewpager/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test('Android Expo Go omits Brownfield from its module probe', () => {
  const dir = mkdtempSync(join(tmpdir(), 'phone-qa-'));
  try {
    const manifest = join(dir, 'package.json');
    const out = join(dir, 'modules.generated.ts');
    writeFileSync(manifest, JSON.stringify({ dependencies: { expo: '*', 'expo-brownfield': '*' } }));
    execFileSync(process.execPath, [
      fileURLToPath(new URL('./gen-modules.mts', import.meta.url)), '--platform', 'android', '--package', manifest, '--out', out,
    ]);
    const generated = readFileSync(out, 'utf8');
    assert.match(generated, /require\("expo"\)/);
    assert.doesNotMatch(generated, /expo-brownfield/);
    execFileSync(process.execPath, [
      fileURLToPath(new URL('./gen-modules.mts', import.meta.url)), '--platform', 'ios', '--package', manifest, '--out', out,
    ]);
    assert.match(readFileSync(out, 'utf8'), /expo-brownfield/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test('Expo Go module probe does not require modules that need a development build', () => {
  const dir = mkdtempSync(join(tmpdir(), 'phone-qa-'));
  try {
    const manifest = join(dir, 'package.json');
    const out = join(dir, 'modules.generated.ts');
    writeFileSync(manifest, JSON.stringify({ dependencies: { expo: '*', 'expo-app-metrics': '*', 'expo-observe': '*' } }));
    for (const platform of ['android', 'ios']) {
      const log = execFileSync(process.execPath, [
        fileURLToPath(new URL('./gen-modules.mts', import.meta.url)), '--platform', platform, '--package', manifest, '--out', out,
      ]);
      assert.match(log.toString(), /expo-app-metrics.*ExpoAppMetrics/);
      assert.match(log.toString(), /expo-observe.*ExpoObserve/);
      const generated = readFileSync(out, 'utf8');
      assert.match(generated, /require\("expo"\)/);
      assert.doesNotMatch(generated, /expo-app-metrics|expo-observe/);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
