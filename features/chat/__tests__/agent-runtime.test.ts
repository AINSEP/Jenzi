import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { evalProfilePrefix } from '../src/contract.ts';
import { createAgentRuntime } from '../src/server/agent.ts';
import { nativeRunError } from '../src/server/run-failure.ts';

test('runtime construction preserves parent configuration and applies consistent inventory admission', async () => {
  const scratch = await mkdtemp(join(tmpdir(), evalProfilePrefix));
  const profile = join(scratch, 'profile');
  const data = join(profile, 'opencode-data');
  const config = join(profile, 'opencode-config');
  const connector = { command: process.execPath, args: [], env: {} };
  // Inventory only uses the constructor's guidance and connector ports.
  const ports = {
    guidance: { ownerApprovalInstruction: '', guideInstruction: '' },
    connectors: { bridge: connector, legacyAgy: connector },
  } as Parameters<typeof createAgentRuntime>[2];
  const runtimes: ReturnType<typeof createAgentRuntime>[] = [];
  try {
    await mkdir(profile);
    await Promise.all([mkdir(data), mkdir(config)]);
    const env = {
      JENZI_EVAL_PROFILE_ROOT: profile,
      JENZI_EVAL_OPENCODE_DATA: data,
      JENZI_EVAL_OPENCODE_CONFIG: config,
      OPENCODE_CONFIG: 'fixture.json',
      OPENCODE_CONFIG_CONTENT: '{}',
    };
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    runtimes.push(createAgentRuntime(profile, process.cwd(), ports));
    runtimes.push(createAgentRuntime(profile, process.cwd(), ports));

    for (const [name, value] of Object.entries(env)) expect(process.env[name]).toBe(value);
    await Promise.all(runtimes.map(runtime => expect(runtime.inventory(false, new AbortController().signal))
      .rejects.toThrow(/Ambient OpenCode config overrides are not allowed.*\[NATIVE_AMBIENT_CONFIG\]/)));
  } finally {
    vi.unstubAllEnvs();
    await Promise.all(runtimes.map(runtime => runtime.dispose()));
    await rm(scratch, { recursive: true, force: true });
  }
});

test('long native errors disclose the cut after masking credentials and web addresses', () => {
  const credential = ['fixture', 'exact', 'credential'].join('_');
  const url = 'https://example.invalid/secret-path';
  const prefix = `Error: opening ${url} ` + 'x'.repeat(657) + ' ';
  const stderr = prefix + credential + ' tail '.repeat(50);
  const notice = nativeRunError({ failure: 'Agent exited', stderr }, credential);
  expect(notice).toContain('[redacted URL]');
  expect(notice).not.toMatch(/example\.invalid|fixture_exact/);
  expect(notice).toMatch(/\n\[Cut here\. The rest is not shown\.\]$/);
  expect(nativeRunError({ failure: 'Too busy', stderr: '' })).toBe('Too busy');
});

test('a damaged personal CLI settings file keeps the runtime starting with personal tools off', async () => {
  const data = await mkdtemp(join(tmpdir(), 'jenzi-cli-settings-'));
  const file = join(data, 'agent', 'cli-settings.json');
  const record = vi.fn();
  const connector = { command: process.execPath, args: [], env: {} };
  const ports = { guidance: { ownerApprovalInstruction: '', guideInstruction: '' },
    connectors: { bridge: connector, legacyAgy: connector }, reporter: { record } } as unknown as Parameters<typeof createAgentRuntime>[2];
  try {
    await mkdir(join(data, 'agent'));
    for (const damaged of ['', '{"cliIsolation":"inh', 'null']) {
      await writeFile(file, damaged);
      record.mockClear();
      const runtime = createAgentRuntime(data, process.cwd(), ports);
      try {
        // Never widen access because a file could not be read.
        expect(runtime.personalCliTools.get()).toEqual({ enabled: false });
        expect(record).toHaveBeenCalledOnce();
        expect(await readFile(file, 'utf8')).toBe(damaged);
      } finally { await runtime.dispose(); }
    }
  } finally { await rm(data, { recursive: true, force: true }); }
});
