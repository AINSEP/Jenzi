import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { valid } from 'semver';
import validateName from 'validate-npm-package-name';
import { redactSecrets, ToolInputError, ToolInputNormalizationError } from '@jini-ai/core';
import { verifyPackageLock } from '@jini-ai/devops/checks/package-lock';
import { withFileLock } from '@jini-ai/platform/fs';
import { execFileBuffered } from '@jini-ai/platform/shell';
import { linkedLayout } from './composition/linked-layout.ts';
import linkedStarter from '../../../examples/linked-task-list/package.json' with { type: 'json' };
import { expoDependencies } from './starter.ts';
import { describeChildExit } from '@jini-ai/core/redaction';
import { appNpmEnv, withAppTaskStage } from './app-task-stage.ts';
import { appLock, appManifest, removeSharedPackages } from './shared-package-tree.ts';

// npm permits mixed-case names for existing registry packages.
const validName = (name: unknown): name is string => {
  if (typeof name !== 'string' || name.length > 214 || /[^\w.@/-]|[@/][._-]/.test(name)) return false;
  // These two npm publishing exclusions have always been valid registry lookups here.
  return validateName(name).validForOldPackages || /^(node_modules|favicon\.ico)$/i.test(name);
};

const validVersion = (version: unknown): version is string => {
  if (typeof version !== 'string' || version.length > 128 || version.trim() !== version || version.startsWith('v')) return false;
  // Pins check syntax only. Keep leading zeros for validation, but avoid semver's safe-integer
  // ceiling for large components. The original pin is always passed through unchanged.
  return valid(version.replace(/[1-9]\d{15,}/g, '1')) !== null;
};

// What npm resolves from the registry: an exact version, a range (^1.2.0, >=2 <3, 1.x) or a dist-tag (latest).
// Never a URL, git, file: or npm: alias, so the approved-registry lockfile check below still covers every install.
const registrySpec = /^[\w.*^~<>=|+ -]+$/;
const validSpec = (version: unknown): version is string => typeof version === 'string' && version.length > 0
  && version.trim() === version && registrySpec.test(version);

/** workspace.add_package input. npm resolves the version (or Expo's SDK range, or latest) and Jenzi saves the exact pin. */
export function packageRequest({ name, version }: Record<string, unknown>): { name: string; version: string | undefined } {
  if (!validName(name)) throw new ToolInputNormalizationError({ message: 'Provide an npm registry package name, not a URL or a path.' });
  if (version !== undefined && version !== '' && !validSpec(version)) {
    throw new ToolInputNormalizationError({ message: 'Provide a registry version: exact (1.2.3), a range (^1.2.0) or a tag (latest), or leave version out.' });
  }
  return { name, version: version || undefined };
}

export type PackageRequest = ReturnType<typeof packageRequest>;
export type PackageChange = { action: 'add'; requests: readonly PackageRequest[] }
  | { action: 'update' | 'remove'; requests: readonly [PackageRequest] };

/** Approval choices identify packages by name, so every offered name must identify one spec. */
export function packageRequests(input: Record<string, unknown>): PackageRequest[] {
  if (!Object.hasOwn(input, 'packages')) return [packageRequest(input)];
  if (Object.hasOwn(input, 'name') || Object.hasOwn(input, 'version') || !Array.isArray(input.packages) || !input.packages.length) {
    throw new ToolInputNormalizationError({ message: 'Provide one nonempty packages list or a single name and optional version.' });
  }
  const names = new Set<string>();
  return input.packages.map(item => {
    if (!record(item) || Object.keys(item).some(key => key !== 'name' && key !== 'version')) {
      throw new ToolInputNormalizationError({ message: 'Each package needs a name and optional version only.' });
    }
    const request = packageRequest(item);
    if (names.has(request.name)) throw new ToolInputNormalizationError({ message: 'Request each package name only once.' });
    names.add(request.name);
    return request;
  });
}

/** Why this app cannot add this package, or undefined. Only real conflicts: a phone app keeps the SDK's single React and Expo. */
export function packageRefusal(name: string, app: { platform: string; faces: { web: boolean; mobile: boolean } }) {
  if (app.faces.mobile && Object.hasOwn(expoDependencies, name)) return `${name} comes with the Expo SDK. Import it directly.`;
}

export function packagePin({ name, version }: Record<string, unknown>) {
  if (!validName(name)) throw new ToolInputNormalizationError({ message: 'Provide an npm registry package name, not a URL or a path.' });
  if (!validVersion(version)) throw new ToolInputNormalizationError({ message: 'Provide an exact semver version, for example 1.2.3.' });
  return { name, version };
}

export function packageRegistry(value = 'https://registry.npmjs.org/') {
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

async function installedDependencies(directory: string): Promise<Record<string, unknown>> {
  const content = await readIfPresent(join(directory, 'package.json'));
  return content === undefined ? {} : JSON.parse(content).dependencies ?? {};
}

export async function dependencyPins(directory: string) {
  return Object.fromEntries(Object.entries(await installedDependencies(directory)).map(([name, version]) => {
    const pin = packagePin({ name, version });
    return [pin.name, pin.version];
  }));
}

/** Updates and removals are limited to direct, app-managed pins. A stale manifest cannot grant ownership of SDK packages. */
export function packageEditRefusal(name: string, pins: Record<string, string>, shared?: Readonly<Record<string, string>>) {
  if (shared && Object.hasOwn(shared, name)) return name + ' is managed by the shared Expo SDK.';
  if (!Object.hasOwn(pins, name)) return name + ' is not a direct package of this app. Check workspace.list_packages.';
}

export async function dependencyNames(directory: string) {
  return new Set(Object.entries(await installedDependencies(directory)).filter(([name, version]) => validName(name) && validVersion(version)).map(([name]) => name));
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** Project reviewed direct pins onto existing app manifests. Private backups
 * fill older missing pins without replacing owner scripts or package metadata. */
export function manifestPatch(files: Record<string, string>, edits: Record<string, string | undefined>, mobile: boolean, missingOnly = false) {
  const patch: Record<string, string> = {};
  const paths = mobile ? ['package.json', 'mobile/package.json'] : ['package.json'];
  for (const path of paths) {
    const original = files[path];
    if (original === undefined) continue;
    const invalid = () => new ToolInputError({ message: 'Check the manifest and dependencies in ' + path + ' before changing packages.' });
    let manifest: unknown;
    try { manifest = JSON.parse(original); } catch { throw invalid(); }
    if (!record(manifest)) throw invalid();
    const current = manifest.dependencies;
    if (current !== undefined && !record(current)) throw invalid();
    const dependencies: Record<string, unknown> = { ...current };
    let changed = false;
    for (const [name, version] of Object.entries(edits)) {
      if (missingOnly && Object.hasOwn(dependencies, name)) continue;
      if (version === undefined) {
        if (!Object.hasOwn(dependencies, name)) continue;
        delete dependencies[name];
      } else {
        if (dependencies[name] === version) continue;
        dependencies[name] = version;
      }
      changed = true;
    }
    if (changed) {
      if (Object.keys(dependencies).length) manifest.dependencies = dependencies;
      else delete manifest.dependencies;
      patch[path] = JSON.stringify(manifest, null, 2) + '\n';
    }
  }
  return patch;
}

function verifyRegistryLock(lockfileText: string, registry: string, requests: readonly PackageRequest[] = [], includeStarterRegistry = false) {
  // Shipping retains the starter's public npm resolutions alongside app additions from the approved registry.
  const allowedRegistries = includeStarterRegistry ? [packageRegistry(), registry] : [registry];
  const result = verifyPackageLock({ lockfileText, allowedRegistries },
    { requiredPackages: requests.map(({ name }) => name) });
  if (result.ok) return;
  if (result.reason === 'unapproved-resolution') {
    throw new ToolInputError({ message: 'Lockfile entry ' + result.entry +
      ' must resolve to a tarball under the approved registry ' + new URL(registry).href +
      '. Git, local paths, links and URLs outside this registry are not allowed.' });
  }
  throw new ToolInputError({ message: 'npm did not write a preview package lockfile with a verifiable package tree.' });
}

type OutputAdditions = Readonly<Record<string, readonly string[]>>;
type NpmQueryNode = { name: string; location: string; from: string[]; to: string[] };

function addedLocations(nodes: NpmQueryNode[], additions: OutputAdditions) {
  const found = new Set<string>();
  for (const [scope, names] of Object.entries(additions)) {
    for (const name of names) {
      const node = nodes.find(item => item.name === name && item.from.includes(scope));
      if (!node) throw new ToolInputError({ message: 'The phone lockfile is missing the added package ' + name + '.' });
      found.add(node.location);
    }
  }
  return found;
}

/** npm supplies the actual edges, including hoisted dependencies and peers. Only check
 * packages reachable from the dependencies Jenzi put into the staged manifests. */
async function verifyPhoneAdditions(directory: string, lock: string, additions: OutputAdditions, registry: string, signal: AbortSignal) {
  if (!Object.values(additions).some(names => names.length)) return;
  const result = await execFileBuffered('npm', ['query', '--package-lock-only', '--cache', join(directory, '.npm-cache'), '*'],
    { cwd: directory, env: appNpmEnv(directory), signal, timeout: 20_000, maxBuffer: 24 * 1024 * 1024 });
  signal.throwIfAborted();
  if (!result.ok) throw new ToolInputError({ message: 'Could not inspect the staged phone dependencies.' });
  const nodes: NpmQueryNode[] = JSON.parse(result.stdout);
  const edges = new Map(nodes.map(node => [node.location, node.to]));
  const included = addedLocations(nodes, additions);
  for (const location of included) for (const next of edges.get(location) ?? []) included.add(next);
  const { packages } = JSON.parse(lock);
  const selected = Object.fromEntries([...included].map(location => [location, packages[location] ?? null]));
  verifyRegistryLock(JSON.stringify({ lockfileVersion: 3, packages: { '': {}, ...selected } }), registry, [], true);
}

class PhoneLockInstallError extends ToolInputError {
  readonly unavailable: boolean;
  constructor(unavailable: boolean, detail: string) {
    super({ message: 'Could not update the phone output lockfile. ' + detail });
    this.unavailable = unavailable;
  }
}

/** Update a shipping copy using npm's own resolver and the reviewed lock as its starting point. */
export async function refreshPhoneOutputLock(directory: string, signal: AbortSignal, additions: OutputAdditions = {}, offline = false) {
  const path = join(directory, 'package-lock.json');
  const registry = packageRegistry(process.env.JENZI_NPM_REGISTRY);
  const cache = join(directory, '.npm-cache');
  try {
    const result = await execFileBuffered('npm', [
      'install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund',
      '--fetch-retries=0', ...(offline ? ['--offline'] : []),
      '--registry', registry, '--cache', cache,
      '--userconfig', join(directory, '.npmrc-user'), '--globalconfig', join(directory, '.npmrc-global'),
    ], { cwd: directory, env: appNpmEnv(directory), signal, timeout: 90_000 });
    signal.throwIfAborted();
    if (!result.ok) {
      const unavailable = /\b(?:EAI_AGAIN|ENOTFOUND|ENETUNREACH|EHOSTUNREACH|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTCACHED|E50[234])\b/.test(result.stderr);
      const exit = describeChildExit({ exitCode: typeof result.code === 'number' ? result.code : undefined, signal: result.error?.signal });
      throw new PhoneLockInstallError(unavailable, `npm ${exit}. ` + redactSecrets({ input: result.stderr }).slice(-700));
    }
    const lock = await readFile(path, 'utf8');
    await verifyPhoneAdditions(directory, lock, additions, registry, signal);
    return lock;
  } finally {
    await rm(cache, { recursive: true, force: true });
  }
}

/**
 * Apply app-approved pins over the starter's own versions, keeping versions the owner wrote.
 * An app's lockfile records what its own starter asked for, so apps made with an earlier starter count too.
 */
export function linkedPackageEdits(files: Record<string, string>, pins: Record<string, string>) {
  const { dependencies = {}, devDependencies = {} } = JSON.parse(files['package.json'] ?? '{}');
  const locked = JSON.parse(files['package-lock.json'] ?? '{}').packages?.['']?.dependencies;
  const starter = { ...linkedStarter.dependencies, ...locked };
  return Object.fromEntries(Object.entries(pins).filter(([name, version]) =>
    version !== dependencies[name] && !Object.hasOwn(devDependencies, name) &&
    (!Object.hasOwn(dependencies, name) || dependencies[name] === starter[name])));
}

function linkedOutputManifests(files: Record<string, string>, edits: Record<string, string>, shared: Record<string, string>) {
  const rootPath = 'package.json';
  const mobile = linkedLayout(files).mobile;
  const phonePath = mobile + '/package.json';
  const rootText = manifestPatch(files, edits, false)[rootPath] ?? files[rootPath]!;
  if (!Object.keys(shared).length) return { [rootPath]: rootText };
  const root = JSON.parse(rootText);
  const phone = JSON.parse(files[phonePath] ?? '{}');
  root.workspaces ??= [mobile];
  return {
    [rootPath]: JSON.stringify(root, null, 2) + '\n',
    [phonePath]: JSON.stringify({ ...phone, dependencies: { ...shared, ...phone.dependencies } }, null, 2) + '\n',
  };
}

/** Stage the private app lock entries as npm's starting data. Keep starter entries for
 * shared slots except where an app-approved root pin explicitly replaces that slot. */
async function installedLockSeed(previous: string | undefined, deps: string, edits: Record<string, string>) {
  const installed = await readIfPresent(join(deps, 'package-lock.json'));
  if (!installed) return previous;
  verifyRegistryLock(installed, packageRegistry(process.env.JENZI_NPM_REGISTRY), [], true);
  const app = JSON.parse(installed).packages;
  const base = JSON.parse(previous ?? '{"lockfileVersion":3,"packages":{"":{}}}');
  const approved = new Set(Object.keys(edits).map(name => 'node_modules/' + name));
  for (const [path, entry] of Object.entries(app)) {
    if (path && (approved.has(path) || !Object.hasOwn(base.packages, path))) base.packages[path] = entry;
  }
  // npm reads the staged roots and resolves the final graph. A v2 lock repeats its old graph.
  base.lockfileVersion = 3;
  delete base.dependencies;
  return JSON.stringify(base);
}

const refreshLockNotice = 'Run npm install from the project root to refresh the lockfile.';

async function sourcePhoneLock(input: Record<string, string>, seed: string | undefined, additions: OutputAdditions, signal: AbortSignal) {
  const stage = (offline: boolean) => withAppTaskStage({
    files: { ...input, ...(seed !== undefined && { 'package-lock.json': seed }) }, signal,
  }, cwd => refreshPhoneOutputLock(cwd, signal, additions, offline));
  try { return await stage(true); }
  catch (error) {
    if (!(error instanceof PhoneLockInstallError)) throw error;
  }
  try { return await stage(false); }
  catch (error) {
    if (!(error instanceof PhoneLockInstallError) || !error.unavailable) throw error;
  }
}

/** Linked exports project approved pins onto a copy of the starter and never mutate its saved lock. */
export async function linkedOutputPackages(files: Record<string, string>, pins: Record<string, string>,
  shared: Record<string, string>, deps: string, signal: AbortSignal) {
  const edits = linkedPackageEdits(files, pins);
  if (!files['package.json']) return { files };
  if (files['package-lock.json'] !== undefined && !Object.keys(edits).length && !Object.keys(shared).length) return { files };
  const input = linkedOutputManifests(files, edits, shared);
  const seed = await installedLockSeed(files['package-lock.json'], deps, edits);
  const additions = { '': Object.keys(edits), [linkedLayout(files).mobile]: Object.keys(shared) };
  const lock = await sourcePhoneLock(input, seed, additions, signal);
  const output: Record<string, string> = { ...files, ...input };
  if (lock !== undefined) return { files: { ...output, 'package-lock.json': lock } };
  delete output['package-lock.json'];
  return { files: output, skipped: { path: 'package-lock.json', reason: refreshLockNotice } };
}

/** npm can keep a removed package as a transitive dependency, but the direct pins must reflect only the approved changes. */
async function verifyDirectPins(staging: string, before: Record<string, string>, packages: Record<string, unknown>,
  local: readonly PackageRequest[], remove: boolean) {
  const direct = await dependencyPins(staging);
  const root = packages[''];
  const locked = record(root) && record(root.dependencies) ? root.dependencies : {};
  const expected = new Set(Object.keys(before));
  for (const { name } of local) {
    if (remove) expected.delete(name);
    else expected.add(name);
  }
  if (expected.size !== Object.keys(direct).length || expected.size !== Object.keys(locked).length) {
    throw new ToolInputError({ message: 'npm changed the set of direct packages beyond the approved request.' });
  }
  for (const name of expected) {
    const version = direct[name];
    const entry = packages['node_modules/' + name];
    const request = local.find(pkg => pkg.name === name);
    const installed = JSON.parse(await readFile(join(staging, 'node_modules', name, 'package.json'), 'utf8'));
    if (!Object.hasOwn(direct, name) || locked[name] !== version || !record(entry) || entry.version !== version ||
        installed.name !== name || installed.version !== version ||
        (request ? validVersion(request.version) && request.version !== version : before[name] !== version)) {
      throw new ToolInputError({ message: 'npm did not install the exact approved version of ' + name + '.' });
    }
  }
  return direct;
}

/** Stage npm with app-local config/cache. Publish only a verified dependency
 * tree, preserving the previous install on failure. */
export function changePackages(app: string, change: PackageChange, registry: string, signal: AbortSignal,
  shared: Readonly<Record<string, string>> | undefined,
  savePins: (changes: Record<string, string | undefined>) => Promise<void>): Promise<{ name: string; version: string; shared?: true }[]> {
  signal.throwIfAborted();
  const { requests, action } = change;
  const remove = action === 'remove';
  const local = requests.filter(({ name }) => !shared || !Object.hasOwn(shared, name));
  const pins = (versions: Record<string, string>) => requests.map(({ name }) => shared && Object.hasOwn(shared, name)
    ? { name, version: shared[name], shared: true as const } : { name, version: versions[name] });
  if (!local.length && action === 'add') return Promise.resolve(pins({}));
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
      const source = manifest ?? JSON.stringify({ name: 'jenzi-preview-deps', private: true });
      await writeFile(join(staging, 'package.json'), shared ? appManifest(source, shared) : source);
      const before = await dependencyPins(staging);
      if (action !== 'add') {
        const refusal = packageEditRefusal(requests[0].name, before, shared);
        if (refusal) throw new ToolInputError({ message: refusal });
      }
      const lock = await readIfPresent(join(live, 'package-lock.json'));
      if (lock !== undefined) {
        const retained = shared ? appLock(lock, shared).text : lock;
        // An older lock can refer to another registry. Check it before npm follows any saved URLs.
        verifyRegistryLock(retained, registry);
        await writeFile(join(staging, 'package-lock.json'), retained);
      }
      const result = await execFileBuffered('npm', [
        remove ? 'uninstall' : 'install', '--ignore-scripts', '--no-audit', '--no-fund', '--save-exact', '--global=false',
        '--registry', registry, '--cache', join(staging, '.npm-cache'),
        '--userconfig', join(staging, '.npmrc-user'), '--globalconfig', join(staging, '.npmrc-global'),
        '--', ...local.map(({ name, version }) => remove ? name : name + '@' + (version ?? 'latest')),
      ], { cwd: staging, env: appNpmEnv(staging), signal, timeout: 90_000 });
      signal.throwIfAborted();
      if (!result.ok) {
        const detail = result.code === 'ENOENT' ? 'Make npm available on PATH.' : redactSecrets({ input: result.stderr }).slice(-800);
        const endedBy = (result.error as (Error & { signal?: string | null }) | null)?.signal;
        const exit = endedBy ? 'signal ' + endedBy
          : typeof result.code === 'number' ? 'exit code ' + result.code
          : String(result.code).startsWith('ERR_') ? 'error ' + result.code : 'npm could not be started';
        throw new ToolInputError({ message: 'Could not ' + (remove ? 'remove' : 'install') + ' the preview package (' + exit + '). ' + detail });
      }
      // Check the entire registry graph before dropping SDK nodes. Ordinary npm peers stay installed.
      const verified = await readIfPresent(join(staging, 'package-lock.json')) ?? '';
      verifyRegistryLock(verified, registry, remove ? [] : local);
      const { packages } = JSON.parse(verified) as { packages: Record<string, unknown> };
      if (shared) await removeSharedPackages(staging, verified, shared);
      const direct = await verifyDirectPins(staging, before, packages, local, remove);
      await rm(join(staging, '.npm-cache'), { recursive: true, force: true });
      await rm(previous, { recursive: true, force: true });
      signal.throwIfAborted();
      if (manifest !== undefined) await rename(live, previous);
      let swapped = false;
      try {
        await rename(staging, live);
        swapped = true;
        // Keep the prior tree until the reviewed source revision has committed.
        // An editor can race npm even while the in-process writer is reserved.
        await savePins(Object.fromEntries(local.map(({ name }) => [name, remove ? undefined : direct[name]])));
      } catch (error) {
        try {
          if (swapped) await rename(live, staging);
          if (manifest !== undefined) await rename(previous, live);
        } catch (restore) { console.error('Could not put the earlier packages back.', restore); }
        throw error;
      }
      await rm(previous, { recursive: true, force: true }).catch(() => {});
      return pins(remove ? before : direct);
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  } });
}
