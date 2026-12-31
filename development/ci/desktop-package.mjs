// jini-first: glue — which Jenzi folders and packages stay out of its desktop package, and the proof that it still
// runs without them. The import audit itself is Jini's (@jini-ai/devops/packaging/electron).
//
//   node development/ci/desktop-package.mjs prune <packaged app>
//   node --experimental-import-meta-resolve development/ci/desktop-package.mjs check <packaged app>
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, realpathSync, rmSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { auditStagedClosure, strippableReason, createNodePackagingFilesystem, createNodeRuntimeResolver } from '@jini-ai/devops/packaging/electron';
import { createTypeScriptImportReader } from '@jini-ai/devops/packaging/electron/typescript';
import ts from 'typescript';

// Only what is listed here is removed. Libraries the server, Vite and the code checks load at run time stay.
const checkout = fileURLToPath(new URL('../../', import.meta.url));
const excludedPaths = [
  // Repository-only folders. Nothing reads them at run time.
  'pnpm-lock.yaml', 'pnpm-workspace.yaml', '.github', 'ADS-memory', 'development', 'docs', 'evals',
  // Tests and their helpers. The helpers import devDependencies, which the package does not install.
  'apps/shell/__tests__', 'apps/shell/e2e', 'apps/shell/server/__tests__',
  ...readdirSync(join(checkout, 'features')).flatMap(name =>
    ['__tests__', 'src/__tests__', 'src/testing', 'src/react'].map(folder => 'features/' + name + '/' + folder)),
  // The `pnpm browser` developer server. It alone imports Playwright.
  'apps/shell/server/browser.mjs',
  'features/appearance/src/themes/fonts.ts', 'features/appearance/src/themes/index.ts',
];
// Optional peers of Jini packages that a production install still adds, and the desktop app never loads.
// The executable supplies `electron` itself. Never skip every optional package: esbuild, Rollup, Oxlint and the
// canvas editor arrive that way and are needed.
const excludedPackages = ['electron', '@electron/get', '@electron-internal/extract-zip', 'playwright', 'playwright-core',
  '@excalidraw/excalidraw', 'html2canvas-pro'];

const storeEntries = (app, name) => readdirSync(join(app, 'node_modules/.pnpm'))
  .filter(entry => entry.startsWith(name.replace('/', '+') + '@'));

const keepScopes = new Set();
function removeDanglingLinks(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) removeDanglingLinks(path);
    else if (entry.isFile() && strippableReason({ relPath: path, keepScopes }) === 'sourceMap') unlinkSync(path);
    else if (entry.isSymbolicLink() && !existsSync(path)) unlinkSync(path);
  }
}

function prune(app) {
  for (const path of excludedPaths) rmSync(join(app, path), { recursive: true, force: true });
  for (const name of excludedPackages) {
    for (const entry of storeEntries(app, name)) {
      rmSync(join(app, 'node_modules/.pnpm', entry), { recursive: true, force: true });
    }
  }
  removeDanglingLinks(app);
}

/** Every file Electron or a child process starts by path, and every source folder the server or Vite reads. */
function runtimeSources(root) {
  const features = readdirSync(join(root, 'features')).map(name => 'features/' + name + '/src');
  return ['apps/shell/desktop.mjs', 'apps/shell/desktop-brand.mjs', 'apps/shell/preview-preload.cjs',
    'apps/shell/composition', 'apps/shell/server', 'apps/shell/src', ...features].map(path => join(root, path));
}

/** Every unresolved import, written without the tree's own path so that two trees compare line by line. */
function unresolved(root) {
  const { problems, optIns, checked } = auditStagedClosure({
    root, scan: runtimeSources(root), packageRoots: [join(root, 'apps/shell')], hostModules: new Set(['electron']),
    fs: createNodePackagingFilesystem({}), imports: createTypeScriptImportReader({ compiler: ts }),
    resolver: createNodeRuntimeResolver({}),
  });
  const relative = line => line.replaceAll(realpathSync(root), '.');
  // Jini reports a missing optional peer as an opt-out. It is compared too: Jenzi uses several of them.
  const found = new Map(problems.map(line => [relative(line), { optIn: false }]));
  for (const line of optIns) found.set(relative(line), { optIn: true });
  return { found, checked };
}

/** Whether a Jini opt-out line names a package this file left out on purpose. */
const droppedPeer = (line, { optIn }) => optIn
  && excludedPackages.some(name => line.includes(' -> ' + name + ' (') || line.includes(' -> ' + name + '/'));

async function checkCodeChecks(app) {
  const { checkAppCode, checkEntry } = await import(pathToFileURL(join(app, 'apps/shell/server/app-code-checks.mjs')));
  const source = {
    platform: 'react', revision: { revisionId: 'desktop-package', generation: 1 },
    files: {
      [checkEntry]: readFileSync(join(app, 'examples/linked-task-list', checkEntry), 'utf8'),
      'web/src/greeting.ts': "export function greeting(): string {\n  return 'Ready';\n}\n",
    },
  };
  const result = await checkAppCode({ id: 'desktop-package', source, read: async () => source,
    signal: AbortSignal.timeout(90_000) });
  assert.ok(result.ok, 'The packaged code checks did not pass:\n' + result.output);
}

const checks = {
  'excluded folders and packages are absent': app => {
    assert.deepEqual(excludedPaths.filter(path => existsSync(join(app, path))), []);
    assert.deepEqual(excludedPackages.flatMap(name => storeEntries(app, name)), []);
  },
  'every import that resolves in the checkout resolves in the package': app => {
    const packaged = unresolved(app);
    const full = unresolved(checkout);
    console.log(`Audited ${packaged.checked} packaged files; ${full.found.size} imports are unresolved in the checkout too.`);
    assert.ok(packaged.checked > 100, 'The audit read too few files to prove anything.');
    // Only a Jini opt-out may lose an excluded package. A plain import of one is a failure like any other.
    const missing = [...packaged.found].filter(([line, kind]) => !full.found.has(line) && !droppedPeer(line, kind));
    assert.deepEqual(missing.map(([line]) => line), []);
  },
  'the code checks run from the packaged libraries': checkCodeChecks,
};

async function check(app) {
  // Report every failed check, not only the first.
  for (const [name, run] of Object.entries(checks)) {
    try {
      await run(app);
      console.log('ok - ' + name);
    } catch (error) {
      console.error('not ok - ' + name + '\n' + error.message);
      process.exitCode = 1;
    }
  }
}

const [command, directory] = process.argv.slice(2);
const app = directory && resolve(directory);
if (!app || !existsSync(join(app, 'apps/shell/package.json')) || app + '/' === checkout) {
  throw new Error('Give the packaged app folder, never the checkout.');
}
if (command === 'prune') prune(app);
else if (command === 'check') await check(app);
else throw new Error('Use prune or check.');
