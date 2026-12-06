import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, cp } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { expoDependencies } from '../server/starter.ts';
import { startShell } from '../server/start.mjs';

test('Jenzi builds and renders an interactive Expo app in a labeled phone web preview', { timeout: 100_000 }, async (t) => {
  const data = await mkdtemp(join(tmpdir(), 'jenzi-expo-e2e-'));
  let shell, browser;
  t.after(async () => {
    try { await browser?.close(); await shell?.close(); }
    finally { await rm(data, { recursive: true, force: true }); }
  });
  const sdk = 'sdk-' + expoDependencies.expo;
  const localSdk = process.env.JENZI_TEST_EXPO_SDK ?? join(homedir(), '.jenzi', 'workspace', 'expo', sdk);
  await cp(localSdk, join(data, 'expo', sdk), { recursive: true, mode: 2 }); // clone where supported, never install here
  process.env.JENZI_SHELL_DATA_DIR = data;
  process.env.JENZI_PORT ??= '5411';
  shell = await startShell();
  browser = await chromium.launch({ executablePath: process.env.JENZI_E2E_CHROMIUM });
  const call = async (tool, input) => {
    const response = await fetch(shell.url + '/api/tools/call', {
      method: 'POST', headers: { origin: shell.url, 'content-type': 'application/json' }, body: JSON.stringify({ tool, input }),
    });
    const body = await response.json();
    assert.equal(response.status, 200, tool + ': ' + JSON.stringify(body).slice(0, 1200));
    return body;
  };
  const { id } = await call('apps.create', { name: 'Expo render check', platform: 'expo' });
  const { revision } = await call('workspace.read_source', { id });
  await call('workspace.write_files', { id, revision, files: {
    'src/hooks.ts': "import { useState } from 'react'; export const useCounter = () => useState(0);",
    'src/App.tsx': `import { Pressable, Text, View } from 'react-native';
import { useCounter } from './hooks';
export default function App() {
  const [count, setCount] = useCounter();
  return <View style={{ flex: 1, justifyContent: 'center', backgroundColor: '#111622', padding: 24 }}>
    <Text accessibilityRole="header" style={{ color: '#eeeefa', fontSize: 36, fontWeight: '700' }}>Hello, Expo.</Text>
    <Text style={{ color: '#bcbce0', marginVertical: 12 }}>Jenzi exported this React Native app to the web.</Text>
    <Pressable accessibilityRole="button" onPress={() => setCount(count + 1)} style={{ backgroundColor: '#b5a4ff', padding: 12, borderRadius: 10 }}>
      <Text style={{ color: '#160e39', fontWeight: '700' }}>Clicks: {count}</Text>
    </Pressable>
  </View>;
}`,
  } });
  const page = await browser.newPage({ viewport: { width: 1040, height: 900 } });
  await page.goto(shell.url + '/live-preview?app=' + id);
  const phone = page.frameLocator('.expo-phone iframe');
  await phone.getByRole('heading', { name: 'Hello, Expo.' }).waitFor({ timeout: 15_000 });
  await phone.getByRole('button', { name: 'Clicks: 0' }).click();
  await phone.getByRole('button', { name: 'Clicks: 1' }).waitFor();
  await page.getByText('Expo web preview', { exact: true }).waitFor({ timeout: 3500 });
  assert.equal(await page.locator('.expo-phone iframe').getAttribute('title'), 'Expo web preview');
  if (process.env.JENZI_E2E_SCREENSHOTS) {
    const dir = resolve(process.env.JENZI_E2E_SCREENSHOTS);
    await mkdir(dir, { recursive: true });
    await page.screenshot({ path: join(dir, '00-expo-phone-web.png') });
  }
});
