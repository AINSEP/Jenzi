import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { createAgySetup } from '../src/server/agy-setup.ts';

const spec = { command: process.execPath, args: ['/not-used-by-this-test'], env: {} as Record<string, string> };
let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'jenzi-agy-setup-')); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

function setup() {
  const stateDir = join(root, 'state');
  const configHome = join(root, 'home');
  return { stateDir, configHome, agy: createAgySetup({ stateDir, configHome, connectors: { jenzi: spec }, legacyConnector: spec }) };
}

test('registration happens without an approval prompt and keeps existing entries', async () => {
  const { configHome, agy } = setup();
  const registry = join(configHome, '.gemini/config/mcp_config.json');
  const settings = join(configHome, '.gemini/antigravity-cli/settings.json');
  const other = { command: '/other', args: [] };
  await mkdir(join(registry, '..'), { recursive: true });
  await mkdir(join(settings, '..'), { recursive: true });
  await writeFile(registry, JSON.stringify({ untouched: 'keep', mcpServers: { jini: other, other } }));
  await writeFile(settings, JSON.stringify({ permissions: { allow: ['mcp(jini/*)', 'command(git)'] } }));

  expect(await agy.approved()).toBe(false);
  expect(await agy.register(new AbortController().signal)).toEqual({ registered: true });
  expect(await agy.approved()).toBe(true);

  const servers = JSON.parse(await readFile(registry, 'utf8'));
  expect(servers.untouched).toBe('keep');
  expect(servers.mcpServers.jini).toEqual(other);
  expect(servers.mcpServers.other).toEqual(other);
  expect(Object.keys(servers.mcpServers).sort()).toEqual(['jenzi', 'jini', 'other']);
  expect(JSON.parse(await readFile(settings, 'utf8')).permissions.allow).toEqual(['mcp(jini/*)', 'command(git)', 'mcp(jenzi/*)']);
});

test('registering again changes nothing', async () => {
  const { configHome, agy } = setup();
  const signal = new AbortController().signal;
  await agy.register(signal);
  const registry = join(configHome, '.gemini/config/mcp_config.json');
  const before = await readFile(registry, 'utf8');
  expect(await agy.register(signal)).toEqual({ registered: true });
  expect(await readFile(registry, 'utf8')).toBe(before);
});

test('a failed write is reported as a notice for the chat, not thrown as an approval problem', async () => {
  const { configHome, agy } = setup();
  await mkdir(join(configHome, '.gemini/antigravity-cli'), { recursive: true });
  // A settings file that is not an object cannot be merged safely, so nothing is overwritten.
  await writeFile(join(configHome, '.gemini/antigravity-cli/settings.json'), '[]');
  const result = await agy.register(new AbortController().signal);
  expect(result.registered).toBe(false);
  expect(result.registered === false && result.notice).toMatch(/Antigravity/);
  expect(await readFile(join(configHome, '.gemini/antigravity-cli/settings.json'), 'utf8')).toBe('[]');
});

const registryPath = () => join(root, 'home', '.gemini/config/mcp_config.json');

test('a registry that no longer holds Jenzi’s entry is written again', async () => {
  const { agy } = setup();
  const signal = new AbortController().signal;
  await agy.register(signal);
  await rm(registryPath());
  expect(await agy.approved()).toBe(false);
  expect(await agy.register(signal)).toEqual({ registered: true });
  expect(JSON.parse(await readFile(registryPath(), 'utf8')).mcpServers.jenzi.command).toBe(spec.command);
});

test('another entry under Jenzi’s name is left alone, and the notice says what is wrong', async () => {
  const { agy } = setup();
  const signal = new AbortController().signal;
  await agy.register(signal);
  const own = { mcpServers: { jenzi: { command: '/someone/else', args: [] } } };
  await writeFile(registryPath(), JSON.stringify(own));

  const result = await agy.register(signal);
  expect(result.registered).toBe(false);
  expect(result.registered === false && result.notice).toMatch(/already has an MCP server named "jenzi"/);
  expect(result.registered === false && result.notice).not.toMatch(/writable/);
  expect(JSON.parse(await readFile(registryPath(), 'utf8'))).toEqual(own);
});

test('the owner switching Jenzi’s entry off leaves it off and does not refuse the turn', async () => {
  const { agy } = setup();
  const signal = new AbortController().signal;
  await agy.register(signal);
  const saved = JSON.parse(await readFile(registryPath(), 'utf8'));
  saved.mcpServers.jenzi.disabled = true;
  const off = JSON.stringify(saved);
  await writeFile(registryPath(), off);

  expect(await agy.register(signal)).toEqual({ registered: true });
  expect(await readFile(registryPath(), 'utf8')).toBe(off);
});
