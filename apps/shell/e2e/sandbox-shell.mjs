import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** Isolate vendor discovery, including home-relative executable and config lookups. */
export async function sandboxShell(scratch, { outsideRepoHome } = {}) {
  const home = outsideRepoHome ?? join(scratch, 'home');
  const bin = join(scratch, 'discovery-bin');
  const temp = join(scratch, 'temp');
  const agyLog = join(scratch, 'agy-argv.jsonl');
  await Promise.all([home, bin, temp].map(path => mkdir(path, { mode: 0o700, recursive: true })));
  await symlink(process.execPath, join(bin, 'node'));
  await writeFile(agyLog, '');
  for (const [name, version] of Object.entries({ claude: '2.1.100 (Claude Code)', codex: 'codex-cli 0.172.0', agy: 'agy 1.4.2', gemini: '0.1.0' })) {
    await writeFile(join(bin, name), `#!${process.execPath}
${name === 'agy' ? "import { appendFileSync } from 'node:fs';" : ''}
const args = process.argv.slice(2);
${name === 'agy' ? `appendFileSync(${JSON.stringify(agyLog)}, JSON.stringify(args) + '\\n');` : ''}
if (args.includes('--version')) console.log(${JSON.stringify(version)});
else if (args[0] === 'auth') console.log(JSON.stringify({ loggedIn: true }));
else if (args[0] === 'login') console.log('Logged in using ChatGPT');
`, { mode: 0o700 });
  }
  const env = { HOME: home, PATH: `${bin}:/usr/bin:/bin`, SHELL: '/bin/sh', TMPDIR: temp, TMP: temp, TEMP: temp,
    AGENT_RUNTIME_HOME: home, AGENT_RUNTIME_RESOURCE_ROOT: home, CLAUDE_BIN: '', CODEX_BIN: '',
    CODEX_HOME: join(home, '.codex'), CLAUDE_CONFIG_DIR: join(home, '.claude'), GEMINI_CLI_HOME: home,
    XDG_CONFIG_HOME: join(home, '.config'), XDG_DATA_HOME: join(home, '.local/share'), XDG_CACHE_HOME: join(home, '.cache') };
  const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  return {
    home,
    agyCalls: async () => (await readFile(agyLog, 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse),
    restore() {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    },
  };
}

/** Bind each preview case to its own test range within a sequential file. */
export function useFixturePorts(t, range) {
  const previous = { JENZI_PORT: process.env.JENZI_PORT, JENZI_PORT_RANGE: process.env.JENZI_PORT_RANGE };
  Object.assign(process.env, { JENZI_PORT: range.split('-')[0], JENZI_PORT_RANGE: range });
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}
