import assert from 'node:assert/strict';
import { cp, realpath } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { expoDependencies } from '../../server/starter.ts';

// Both and Mobile now use the same runtime. Use only an explicitly provisioned
// SDK fixture and change readiness solely in the test's disposable copy.
export async function stageSdk(data) {
  assert.ok(process.env.JENZI_TEST_EXPO_SDK, 'Set JENZI_TEST_EXPO_SDK to a provisioned Expo test fixture.');
  const source = await realpath(process.env.JENZI_TEST_EXPO_SDK);
  const sdk = join(data, 'expo', 'sdk-' + expoDependencies.expo);
  await cp(source, sdk, { recursive: true, mode: 2, verbatimSymlinks: true,
    filter: path => dirname(path) !== source || !basename(path).startsWith('build-') });
  return sdk;
}
