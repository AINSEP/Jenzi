import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

// Resolve real npm with the runner's PATH even after the shell fixture isolates its own PATH.
const runnerPath = process.env.PATH;
const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT ?? join(homedir(), '.local/share/jenzi-test-scratch/fix-job2');
const registryPort = Number(process.env.JENZI_PORT_RANGE?.split('-').at(-1) ?? 5459);
const registry = 'http://127.0.0.1:' + registryPort;
const foreignRegistry = 'http://127.0.0.1:' + (registryPort - 1);
const name = '@jenzi-fixture/label', version = '1.2.3';
const withSiblingDependency = '@jenzi-fixture/with-sibling-dependency';
const withForeignDependency = '@jenzi-fixture/with-foreign-dependency';

export { scratchRoot, registry, name, version, withSiblingDependency, withForeignDependency };

export async function registryFixture(t, { foreign = false, prefix = false, packages = [] } = {}) {
  const approved = registry + (prefix ? '/approved/' : '/');
  await mkdir(scratchRoot, { recursive: true });
  const work = await mkdtemp(join(scratchRoot, 'registry-'));
  t.after(() => rm(work, { recursive: true, force: true }));
  const pkg = join(work, 'package');
  await mkdir(pkg);
  await writeFile(join(pkg, 'index.js'), "module.exports = 'Rendered from the local npm fixture';");
  async function pack(manifest, origin, filename) {
    await writeFile(join(pkg, 'package.json'), JSON.stringify(manifest));
    const archive = join(work, filename);
    await promisify(execFile)('tar', ['-czf', archive, '-C', work, 'package']);
    const tarball = await readFile(archive);
    const published = { ...manifest, dist: { tarball: new URL(filename, origin).href,
      integrity: 'sha512-' + createHash('sha512').update(tarball).digest('base64') } };
    return { tarball, published };
  }
  const label = await pack({ name, version, main: 'index.js', scripts: { postinstall: 'touch ignored-script-ran' } }, approved, 'label.tgz');
  const metadataByPath = new Map(), tarballs = new Map();
  for (const manifest of packages) {
    const file = 'fixture-' + tarballs.size + '.tgz';
    const { published, tarball } = await pack(manifest, approved, file);
    const path = '/' + manifest.name;
    const metadata = metadataByPath.get(path) ?? { name: manifest.name, 'dist-tags': { latest: manifest.version }, versions: {} };
    metadata.versions[manifest.version] = published;
    metadataByPath.set(path, metadata);
    tarballs.set('/' + file, tarball);
  }
  const unexpectedRequests = [];
  async function listen(port, handler) {
    const server = createServer(handler);
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
    t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  }
  let withForeign;
  if (foreign) {
    const leaf = await pack({ name: 'foreign-leaf', version }, foreignRegistry + '/', 'foreign.tgz');
    withForeign = await pack({ name: withForeignDependency, version,
      dependencies: { 'foreign-leaf': leaf.published.dist.tarball } }, approved, 'with-foreign-dependency.tgz');
    await listen(registryPort - 1, (req, res) => {
      unexpectedRequests.push(req.url);
      if (req.url === '/foreign.tgz') res.end(leaf.tarball);
      else res.writeHead(404).end();
    });
  }
  const sibling = prefix ? await pack({ name: 'sibling-leaf', version }, registry + '/other/', 'sibling-leaf.tgz') : undefined;
  const withSibling = prefix ? await pack({ name: withSiblingDependency, version,
    dependencies: { 'sibling-alias': 'npm:sibling-leaf@' + version } }, approved, 'with-sibling-dependency.tgz') : undefined;
  const pathname = new URL(approved).pathname;
  const requests = [];
  let offline = false;
  await listen(registryPort, (req, res) => {
    const path = decodeURIComponent(req.url);
    requests.push(path);
    if (offline) return res.writeHead(503).end();
    const metadata = path === pathname + name ? label : path === pathname + withForeignDependency ? withForeign
      : path === pathname + withSiblingDependency ? withSibling : path === pathname + 'sibling-leaf' ? sibling : undefined;
    if (metadataByPath.has(path)) {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(metadataByPath.get(path)));
    } else if (tarballs.has(path)) {
      res.end(tarballs.get(path));
    } else if (metadata) {
      const { published } = metadata;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ name: published.name, 'dist-tags': { latest: version }, versions: { [version]: published } }));
    } else if (path === pathname + 'label.tgz') {
      res.setHeader('Content-Type', 'application/octet-stream');
      res.end(label.tarball);
    } else if (withForeign && path === pathname + 'with-foreign-dependency.tgz') {
      res.end(withForeign.tarball);
    } else if (withSibling && path === pathname + 'with-sibling-dependency.tgz') {
      res.end(withSibling.tarball);
    } else if (sibling && path === '/other/sibling-leaf.tgz') {
      res.end(sibling.tarball);
    } else {
      res.writeHead(404).end();
    }
  });
  const previous = process.env.JENZI_NPM_REGISTRY;
  process.env.JENZI_NPM_REGISTRY = prefix ? approved : registry;
  t.after(() => {
    if (previous === undefined) delete process.env.JENZI_NPM_REGISTRY;
    else process.env.JENZI_NPM_REGISTRY = previous;
  });
  return { requests, unexpectedRequests, approved, goOffline() { offline = true; } };
}

/** Record the real npm arguments in this actionFixture's private bin without replacing npm's behavior. */
export async function recordNpm(scratch) {
  const bin = join(scratch, 'bin', 'npm');
  await mkdir(join(scratch, 'bin'), { recursive: true });
  const { stdout } = await promisify(execFile)('/bin/sh', ['-c', 'command -v npm'], { env: { PATH: runnerPath } });
  await symlink(stdout.trim(), bin + '.real');
  await writeFile(bin + '.calls', '');
  await writeFile(bin, `#!/bin/sh
set -eu
node -e 'require("node:fs").appendFileSync(process.argv[1],JSON.stringify(process.argv.slice(2))+"\\n")' "$0.calls" "$@"
exec "$0.real" "$@"
`, { mode: 0o700 });
  return async () => (await readFile(bin + '.calls', 'utf8')).split('\n').filter(Boolean).map(JSON.parse);
}

/** Model a desktop launch with npm installed under the user's toolchain prefix. */
export async function npmOutsidePath(scratch, run) {
  const prefix = join(scratch, 'user-toolchain');
  const calls = await recordNpm(prefix);
  const isolatedBin = join(scratch, 'desktop-path');
  await mkdir(isolatedBin);
  await symlink(process.execPath, join(isolatedBin, 'node'));
  const { PATH: path, NPM_CONFIG_PREFIX: previousPrefix } = process.env;
  try {
    await run(() => {
      process.env.PATH = isolatedBin;
      process.env.NPM_CONFIG_PREFIX = prefix;
    }, calls);
  } finally {
    process.env.PATH = path;
    if (previousPrefix === undefined) delete process.env.NPM_CONFIG_PREFIX;
    else process.env.NPM_CONFIG_PREFIX = previousPrefix;
  }
}
