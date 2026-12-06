import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { redactSecrets, ToolInputError, ToolInputNormalizationError } from '@jini-ai/core';
import { withFileLock } from '@jini-ai/platform/fs';
import { execFileBuffered } from '@jini-ai/platform/shell';

const registryName = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const exactVersion = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const validName = (name: unknown): name is string => typeof name === 'string' && name.length <= 214
  && name.trim() === name && registryName.test(name);
const validVersion = (version: unknown): version is string => {
  if (typeof version !== 'string' || version.length > 128 || version.trim() !== version) return false;
  const match = exactVersion.exec(version);
  return Boolean(match && !match[1]?.split('.').some(part => /^0\d+$/.test(part)));
};

export function packagePin({ name, version }: Record<string, unknown>) {
  if (!validName(name)) throw new ToolInputNormalizationError({ message: 'Provide an npm registry package name, not a URL or a path.' });
  if (!validVersion(version)) throw new ToolInputNormalizationError({ message: 'Provide an exact semver version, for example 1.2.3.' });
  return { name, version };
}

export function packageRegistry(value = process.env.JENZI_NPM_REGISTRY ?? 'https://registry.npmjs.org/') {
  let url: URL | undefined;
  try { url = new URL(value); } catch { /* Report a fixed input error below. */ }
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new ToolInputNormalizationError({ message: 'JENZI_NPM_REGISTRY must be an HTTP(S) registry URL without credentials.' });
  }
  return value;
}

export function packageNameForImport(path: string) {
  const parts = path.split('/');
  const length = path.startsWith('@') ? 2 : 1;
  const name = parts.slice(0, length).join('/');
  return validName(name) && parts.slice(length).every(part => part && part !== '.' && part !== '..' && !part.includes('\\'))
    ? name : undefined;
}

function ignoreMissing(error: NodeJS.ErrnoException) {
  if (error.code !== 'ENOENT') throw error;
}
const readIfPresent = (path: string) => readFile(path, 'utf8').catch(ignoreMissing);

export async function dependencyNames(directory: string) {
  const content = await readIfPresent(join(directory, 'package.json'));
  const dependencies = content === undefined ? {} : JSON.parse(content).dependencies ?? {};
  return new Set(Object.entries(dependencies).filter(([name, version]) => validName(name) && validVersion(version)).map(([name]) => name));
}

/** npm never sees the workspace sources or the owner's npm config/cache. Publish
 * a complete install only after it succeeds, preserving the previous tree on failure. */
export function installPackage(app: string, { name, version }: ReturnType<typeof packagePin>, registry: string, signal: AbortSignal) {
  const live = join(app, 'deps');
  const staging = live + '.tmp';
  const previous = live + '.previous';
  return withFileLock({ lockPath: live + '.lock', run: async () => {
    signal.throwIfAborted();
    let manifest = await readIfPresent(join(live, 'package.json'));
    if (manifest === undefined && await readIfPresent(join(previous, 'package.json')) !== undefined) {
      await rename(previous, live);
      manifest = await readIfPresent(join(live, 'package.json'));
    }
    await rm(staging, { recursive: true, force: true });
    await mkdir(staging);
    try {
      await writeFile(join(staging, 'package.json'), manifest ?? JSON.stringify({ name: 'jenzi-preview-deps', private: true }));
      const lock = await readIfPresent(join(live, 'package-lock.json'));
      if (lock !== undefined) await writeFile(join(staging, 'package-lock.json'), lock);
      const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^npm_config_/i.test(key)));
      const result = await execFileBuffered('npm', [
        'install', '--ignore-scripts', '--no-audit', '--no-fund', '--save-exact', '--global=false',
        '--registry', registry, '--cache', join(staging, '.npm-cache'),
        '--userconfig', join(staging, '.npmrc-user'), '--globalconfig', join(staging, '.npmrc-global'), '--', name + '@' + version,
      ], { cwd: staging, env, signal, timeout: 90_000 });
      signal.throwIfAborted();
      if (!result.ok) {
        const detail = result.code === 'ENOENT' ? 'Make npm available on PATH.' : redactSecrets({ input: result.stderr }).slice(-800);
        throw new ToolInputError({ message: 'Could not install the preview package. ' + detail });
      }
      const saved = JSON.parse(await readFile(join(staging, 'package.json'), 'utf8'));
      const installed = JSON.parse(await readFile(join(staging, 'node_modules', name, 'package.json'), 'utf8'));
      if (saved.dependencies?.[name] !== version || installed.version !== version) {
        throw new ToolInputError({ message: 'npm did not install the exact approved version.' });
      }
      await rm(join(staging, '.npm-cache'), { recursive: true, force: true });
      await rm(previous, { recursive: true, force: true });
      signal.throwIfAborted();
      if (manifest !== undefined) await rename(live, previous);
      try { await rename(staging, live); }
      catch (error) {
        if (manifest !== undefined) await rename(previous, live);
        throw error;
      }
      await rm(previous, { recursive: true, force: true }).catch(() => {});
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  } });
}
