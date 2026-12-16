import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expoDependencies } from '../server/starter.ts';

/** The Expo Go packages the fake SDK's bundledNativeModules.json lists. Jenzi stages whatever that file lists. */
export const fixtureGoModules = ['expo-audio', 'expo-file-system', 'expo-document-picker', 'expo-glass-effect'];

const linkedStarter = new URL('../../../examples/linked-task-list/package.json', import.meta.url);

/**
 * Lays out a fake Expo install that Jenzi accepts as complete, by the same rule it uses for a real one:
 * the `.installed` marker, the Expo CLI (the fixture's `cli` script), and a package.json for every
 * starter dependency. `linked` means the Both batch (the linked starter's dependencies); otherwise it is
 * Mobile's SDK (expoDependencies). The names come from the real lists, so a new starter dependency
 * cannot leave these fixtures behind.
 */
export async function fakeExpoInstall(dir, { linked = false, cli }) {
  const names = linked
    ? Object.keys(JSON.parse(await readFile(linkedStarter, 'utf8')).dependencies)
    : [...Object.keys(expoDependencies), ...fixtureGoModules];
  for (const name of names) {
    await mkdir(join(dir, 'node_modules', name), { recursive: true });
    await writeFile(join(dir, 'node_modules', name, 'package.json'), JSON.stringify({ name, version: '0.0.0-fixture' }));
  }
  await mkdir(join(dir, 'node_modules', 'expo', 'bin'), { recursive: true });
  await writeFile(join(dir, 'node_modules', 'expo', 'bin', 'cli'), cli);
  if (!linked) {
    await writeFile(join(dir, 'node_modules', 'expo', 'bundledNativeModules.json'),
      JSON.stringify(Object.fromEntries(fixtureGoModules.map(name => [name, '~1.0.0']))));
  }
  await writeFile(join(dir, '.installed'), '');
}
