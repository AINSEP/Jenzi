import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** Simulate an owner's existing dev-client setup in an isolated fixture after all preview checks. */
export async function prepareFakeEasApp({ profile, id }) {
  const mobile = join(profile, id, 'files', 'mobile');
  const app = join(mobile, 'app.json');
  const manifest = join(mobile, 'package.json');
  const config = JSON.parse(await readFile(app, 'utf8'));
  const pkg = JSON.parse(await readFile(manifest, 'utf8'));
  config.expo.android = { ...config.expo.android, package: 'test.jenzi.fixture' };
  pkg.dependencies = { ...pkg.dependencies, 'expo-dev-client': '1.0.0' };
  await writeFile(app, JSON.stringify(config));
  await writeFile(manifest, JSON.stringify(pkg));
}

/** Only this injected port handles Expo commands. Keep credentials and source text out of receipts. */
export function createFakeEas() {
  const calls = [];
  let count = 0;
  async function run(args, { cwd, env, signal }) {
    signal.throwIfAborted();
    if (!env.EXPO_TOKEN) throw new Error('Expected the fixture token');
    const projectRoot = env.EAS_PROJECT_ROOT;
    const hasCore = args[0] === 'build' && (await readdir(join(projectRoot, 'core'))).length > 0;
    calls.push({ args: [...args], cwd, projectRoot, hasCore });
    const reply = value => ({ ok: true, stdout: JSON.stringify(value), stderr: '' });
    if (args[0] === 'init') {
      const path = join(cwd, 'app.json');
      const app = JSON.parse(await readFile(path, 'utf8'));
      app.expo.extra = { ...app.expo.extra, eas: { projectId: 'fixture-project' } };
      await writeFile(path, JSON.stringify(app));
      return reply({});
    }
    if (args[0] === 'build') {
      const id = 'fixture-build-' + ++count;
      return reply([{ id, status: 'NEW', buildDetailsPageUrl: 'https://expo.dev/fixture/builds/' + id }]);
    }
    if (args[0] === 'build:view') return reply({ id: args[1], status: 'FINISHED' });
    throw new Error('Unexpected Expo fixture command');
  }
  return { calls, run };
}
