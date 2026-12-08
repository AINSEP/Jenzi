import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isBuiltin } from 'node:module';
import { parseArgs } from 'node:util';
import ts from 'typescript';
import { contains, sourceExtension, sourceFiles, workspacePackages } from './workspace.mjs';

const renderer = 'apps/shell/src/features/';
const server = 'apps/shell/server/';

// Temporary ownership for slices that do not have their own package yet.
const previewRendererFiles = new Set([
  'expo-approval.tsx', 'phone-preview.hooks.ts', 'phone-preview.tsx',
  'preview-window.hooks.ts', 'preview.hooks.ts', 'preview.tsx',
]);
const serverOwners = new Map(Object.entries({
  chat: ['agent.ts', 'agent-sessions.ts', 'agy-setup.ts', 'chat-attachments.ts', 'chat-history.ts',
    'codex-session-store.ts', 'folders.ts'],
  // Linked still mixes Board, scaffolding and web preview. Its file-level owner is Preview for now.
  'phone-preview': ['expo-cache.ts', 'expo-phone-lan.ts', 'expo-phone.ts', 'expo-preview.ts',
    'linked.ts', 'linked-web-build.mjs', 'preview.ts'],
  // Projects also owns app-directory operations. Starter also contains the Expo template.
  workspace: ['projects.ts', 'starter.ts', 'terminal.ts'],
  secrets: ['secrets.ts'],
  trash: ['trash.ts', 'trash-record.ts'],
}).flatMap(([owner, files]) => files.map(file => [file, owner])));

const jiniBound = new Set([
  'turn-changes.ts', 'ainsep-tools.ts', 'ainsep-bridge.ts', 'ainsep-discovery.mjs',
  'dependencies.ts', 'port-plan.ts', 'design/samples.ts',
]);

function featureOwner(file, pkg) {
  if (pkg?.kind === 'feature') return pkg.name;
  if (file.startsWith(renderer)) {
    const [slice, ...parts] = file.slice(renderer.length).split('/');
    if (!parts.length) return undefined;
    return slice === 'workspace' && previewRendererFiles.has(parts.join('/')) ? 'phone-preview' : slice;
  }
  if (file.startsWith(server)) {
    const name = file.slice(server.length);
    if (jiniBound.has(name) || name.startsWith('design/samples/')) return undefined;
    if (name.startsWith('design/')) return 'design';
    // Mixed composition files such as project-tools.ts and api.ts remain unowned.
    return serverOwners.get(name);
  }
}

function allTypeBindings(bindings) {
  return bindings && ts.isNamedImports(bindings) && bindings.elements.length > 0
    && bindings.elements.every(element => element.isTypeOnly);
}

function moduleReferences(file, source) {
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const references = [];
  function add(node, kind, typeOnly = false) {
    if (!node) return;
    const literal = ts.isStringLiteralLike(node);
    if (!literal && kind !== 'dynamic import' && kind !== 'require' && kind !== 'require.resolve') return;
    const { line, character } = ast.getLineAndCharacterOfPosition(node.getStart(ast));
    references.push({ specifier: literal ? node.text : node.getText(ast), literal, kind, typeOnly: Boolean(typeOnly), line: line + 1, column: character + 1 });
  }
  function visit(node) {
    if (ts.isImportDeclaration(node)) {
      const { importClause: clause } = node;
      add(node.moduleSpecifier, 'import', clause?.isTypeOnly || (!clause?.name && allTypeBindings(clause?.namedBindings)));
    } else if (ts.isExportDeclaration(node)) {
      const clause = node.exportClause;
      add(node.moduleSpecifier, 're-export', node.isTypeOnly || (clause && ts.isNamedExports(clause)
        && clause.elements.length > 0 && clause.elements.every(element => element.isTypeOnly)));
    } else if (ts.isJSDocImportTag(node)) {
      add(node.moduleSpecifier, 'JSDoc import', true);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      add(node.argument.literal, 'import type query', true);
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      add(node.moduleReference.expression, 'import equals', node.isTypeOnly);
    } else if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) add(node.arguments[0], 'dynamic import');
      if (ts.isIdentifier(node.expression) && node.expression.text === 'require') add(node.arguments[0], 'require');
      if (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'resolve'
        && ts.isIdentifier(node.expression.expression) && node.expression.expression.text === 'require') {
        add(node.arguments[0], 'require.resolve');
      }
    } else if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'URL') {
      const [specifier, base] = node.arguments ?? [];
      if (specifier && ts.isStringLiteralLike(specifier) && sourceExtension.test(specifier.text)
        && base && ts.isPropertyAccessExpression(base) && base.name.text === 'url'
        && ts.isMetaProperty(base.expression) && base.expression.keywordToken === ts.SyntaxKind.ImportKeyword) {
        add(specifier, 'module URL');
      }
    }
    for (const doc of node.jsDoc ?? []) visit(doc);
    ts.forEachChild(node, visit);
  }
  visit(ast);
  return references;
}

function moduleResolver(root) {
  const defaults = { module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    allowJs: true, resolveJsonModule: true };
  const configContexts = new Map();
  const directoryContexts = new Map();
  function makeContext(options) {
    return { options, cache: ts.createModuleResolutionCache(root, path => ts.sys.useCaseSensitiveFileNames ? path : path.toLowerCase(), options) };
  }
  const defaultContext = makeContext(defaults);
  function context(directory) {
    if (directoryContexts.has(directory)) return directoryContexts.get(directory);
    const config = resolve(directory, 'tsconfig.json');
    let found;
    if (existsSync(config)) {
      if (!configContexts.has(config)) {
        const parsed = ts.getParsedCommandLineOfConfigFile(config, {}, {
          ...ts.sys, onUnRecoverableConfigFileDiagnostic: diagnostic => { throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')); },
        });
        const errors = parsed.errors.filter(diagnostic => diagnostic.code !== 18003); // A fixture may omit a project's includes.
        if (errors.length) throw new Error(`${config}: ${errors.map(error => ts.flattenDiagnosticMessageText(error.messageText, '\n')).join('\n')}`);
        configContexts.set(config, makeContext(parsed.options));
      }
      found = configContexts.get(config);
    } else {
      found = directory === root ? defaultContext : context(dirname(directory));
    }
    directoryContexts.set(directory, found);
    return found;
  }
  return (reference, from) => {
    let { specifier } = reference;
    if (reference.kind === 'module URL') {
      const url = new URL(specifier, pathToFileURL(from));
      if (url.protocol !== 'file:') return undefined;
      specifier = fileURLToPath(url);
    } else if (specifier.startsWith('file:')) {
      specifier = fileURLToPath(specifier);
    }
    const local = /^(?:\.{1,2}\/|\/)/.test(specifier) || isAbsolute(specifier);
    if (local) specifier = specifier.split(/[?#]/, 1)[0];
    const { options, cache } = context(dirname(from));
    const compiled = ts.resolveModuleName(specifier, from, options, ts.sys, cache).resolvedModule?.resolvedFileName;
    if (compiled) return realpathSync(compiled);
    // TS does not resolve every non-code import (such as a Vite CSS side effect).
    if (local) {
      const path = resolve(dirname(from), specifier);
      if (existsSync(path) && statSync(path).isFile()) return realpathSync(path);
    }
  };
}

const isFixture = file => /(^|\/)(?:__tests__|tests|e2e|fixtures|testing)(\/|$)|\.(?:test|spec)\.[^.]+$/.test(file);
const isComposition = file => /^apps\/[^/]+\/(?:src\/|server\/)?composition\//.test(file);
const dependencySections = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies',
  'bundleDependencies', 'bundledDependencies'];

function namedPackage(specifier, packagesByName) {
  const parts = specifier.split('/');
  return packagesByName.get(parts.slice(0, specifier.startsWith('@') ? 2 : 1).join('/'));
}

// Match just the package export keys; a relative path to the same file is still a bypass.
function publicEntry(pkg, specifier) {
  const exports = pkg.manifest.exports;
  const subpath = specifier === pkg.name ? '.' : './' + specifier.slice(pkg.name.length + 1);
  if (exports === undefined) return subpath === '.' && pkg.manifest.main ? pkg.manifest.main : undefined;
  if (exports === null) return undefined;
  if (typeof exports === 'string' || Array.isArray(exports) || !Object.keys(exports).some(key => key.startsWith('.'))) {
    return subpath === '.' ? exports : undefined;
  }
  if (Object.hasOwn(exports, subpath)) return exports[subpath];
  for (const [key, target] of Object.entries(exports)) {
    const [prefix, suffix] = key.split('*');
    if (suffix === undefined || !subpath.startsWith(prefix) || !subpath.endsWith(suffix)) continue;
    const value = subpath.slice(prefix.length, subpath.length - suffix.length);
    if (!value || value.split('/').some(part => part === '..' || part === '.')) continue;
    const substitute = entry => typeof entry === 'string' ? entry.replaceAll('*', value)
      : Array.isArray(entry) ? entry.map(substitute)
      : entry && Object.fromEntries(Object.entries(entry).map(([condition, item]) => [condition, substitute(item)]));
    return substitute(target);
  }
}

function entryTargets(entry) {
  if (typeof entry === 'string') return [entry];
  if (Array.isArray(entry)) return entry.flatMap(entryTargets);
  if (!entry || typeof entry !== 'object') return [];
  return Object.values(entry).flatMap(entryTargets);
}

function dependencyPackage(pkg, name, value, packages, packagesByName) {
  const path = /^(?:link:|file:|workspace:)(\.{1,2}\/.*)$/.exec(value)?.[1];
  if (path) {
    const directory = resolve(pkg.path, path);
    if (existsSync(directory)) return packages.find(target => target.path === realpathSync(directory));
    return undefined;
  }
  const alias = /^(?:workspace:|npm:)((?:@[^/]+\/)?[^@/]+)@/.exec(value)?.[1];
  return packagesByName.get(alias ?? name);
}

function runtimeOf(file) {
  if (!file) return undefined;
  // Shell theme defaults/token data, like its shared validators, are used in both runtimes.
  if (/^apps\/shell\/src\/(?:shared\/|themes\/(?:config|contract)\.ts$)/.test(file)) return undefined;
  if (/^apps\/shell\/src\//.test(file) || /^apps\/admin\/src\//.test(file)
    || /^features\/[^/]+\/src\/(?:react|browser)\//.test(file)) return 'browser';
  if (/^apps\/shell\/server\//.test(file) || /^apps\/shell\/(?:desktop|preload)[^/]*\.[cm]?[jt]s$/.test(file)
    || /^features\/[^/]+\/src\/(?:server|node|desktop)\//.test(file)) return 'node';
}

function entryRuntime(pkg, specifier) {
  if (!pkg || !specifier.startsWith(pkg.name + '/')) return undefined;
  const [group] = specifier.slice(pkg.name.length + 1).split('/');
  if (group === 'react' || group === 'browser') return 'browser';
  if (['server', 'node', 'desktop', 'preload'].includes(group)) return 'node';
}

export function checkBoundaries(root = process.cwd()) {
  root = realpathSync(root);
  const packages = workspacePackages(root);
  const packagesByName = new Map(packages.map(pkg => [pkg.name, pkg]));
  const roots = packages.filter(pkg => ['app', 'feature', 'contracts'].includes(pkg.kind)).map(pkg => pkg.path);
  const files = [...new Set(roots.flatMap(directory => [...sourceFiles(directory)]))].sort();
  const toLocal = absolute => relative(root, absolute).split(sep).join('/');
  const resolveModule = moduleResolver(root);
  const results = [];
  const imports = new Map();
  const runtimeSeeds = new Map();
  const addSeed = (file, runtime) => {
    if (!runtime || !file || isFixture(file)) return;
    if (!runtimeSeeds.has(runtime)) runtimeSeeds.set(runtime, new Set());
    runtimeSeeds.get(runtime).add(file);
  };
  const reportFinding = (edge, rule) => results.push({ ...edge, rule });
  const scopedPackage = (absolute, file) => absolute && !file.split('/').includes('node_modules')
    ? packages.find(({ path }) => contains(path, absolute)) : undefined;
  const baseRules = edge => {
    if (!edge.sourceOwner) return;
    if (edge.targetOwner && edge.targetOwner !== edge.sourceOwner) reportFinding(edge, 'feature-to-feature');
    else if (!edge.targetOwner && edge.targetPkg?.kind === 'app') reportFinding(edge, 'feature-to-app');
  };
  for (const pkg of packages) {
    if (pkg.kind !== 'feature') continue;
    for (const section of dependencySections) {
      const raw = pkg.manifest[section];
      const declarations = Array.isArray(raw) ? raw.map(name => [name, '']) : Object.entries(raw ?? {});
      for (const [name, value] of declarations) {
        const targetPkg = dependencyPackage(pkg, name, value, packages, packagesByName);
        if (!targetPkg) continue;
        baseRules({ from: toLocal(resolve(pkg.path, 'package.json')), line: 1, column: 1,
          specifier: section + ':' + name, target: toLocal(targetPkg.path), kind: 'manifest', typeOnly: false,
          sourceOwner: pkg.name, targetOwner: targetPkg.kind === 'feature' ? targetPkg.name : undefined, targetPkg });
      }
    }
    const entries = pkg.manifest.exports;
    if (entries && typeof entries === 'object' && !Array.isArray(entries)) {
      for (const [key, entry] of Object.entries(entries)) {
        for (const target of entryTargets(entry)) {
          const file = toLocal(resolve(pkg.path, target));
          addSeed(file, entryRuntime(pkg, pkg.name + key.slice(1)));
        }
      }
    }
  }
  for (const absolute of files) {
    const from = toLocal(absolute);
    const sourcePkg = scopedPackage(absolute, from);
    const sourceOwner = featureOwner(from, sourcePkg);
    addSeed(from, runtimeOf(from));
    const references = moduleReferences(from, readFileSync(absolute, 'utf8'));
    const outgoing = [];
    imports.set(from, outgoing);
    for (const reference of references) {
      const { specifier, kind, literal, typeOnly } = reference;
      if (!literal) {
        if (!isFixture(from)) {
          reportFinding({ from, ...reference, sourceOwner, target: '(computed)' }, 'nonliteral-module-import');
        }
        continue;
      }
      const named = namedPackage(specifier, packagesByName);
      const entry = named?.kind === 'feature' ? publicEntry(named, specifier) : undefined;
      const resolved = resolveModule(reference, absolute) ?? (named && entryTargets(entry)
        .map(path => resolve(named.path, path)).filter(path => contains(named.path, path) && existsSync(path))
        .map(path => realpathSync(path))[0]);
      const resolvedPath = resolved && toLocal(resolved);
      const resolvedPkg = scopedPackage(resolved, resolvedPath);
      const targetPkg = resolvedPkg ?? named;
      const target = resolvedPkg || !named ? resolvedPath : toLocal(named.path);
      const targetOwner = target && featureOwner(target, targetPkg);
      const edge = { from, ...reference, target, sourceOwner, targetOwner, targetPkg };
      baseRules(edge);

      if (targetPkg?.kind === 'feature' && sourcePkg !== targetPkg) {
        if (named !== targetPkg || !entryTargets(entry).length) reportFinding(edge, 'feature-public-entry');
        if (sourcePkg?.kind === 'app' && !isFixture(from) && !isComposition(from)) reportFinding(edge, 'feature-composition');
      }
      if (!isFixture(from) && (target && isFixture(target) || named?.kind === 'feature' &&
        /\/(?:testing|fixtures)(?:\/|$)/.test(specifier))) reportFinding(edge, 'production-to-fixture');
      if (resolved && !contains(root, resolved) && (kind === 'module URL' || /^(?:\.{1,2}\/|\/|file:)/.test(specifier)
        || sourceOwner && !resolved.split(sep).includes('node_modules'))) reportFinding(edge, 'sibling-source');
      if (!typeOnly) outgoing.push({ ...edge,
        targetRuntime: entryRuntime(targetPkg, specifier) ?? runtimeOf(target)
          ?? (isBuiltin(specifier) || specifier === 'electron' ? 'node'
            : /^(?:react|react-dom)(?:\/|$)/.test(specifier) ? 'browser' : undefined) });
    }
  }

  // Walk each runtime's local imports, so a neutral helper cannot bridge to the other
  // runtime unnoticed. Do not follow third-party internals or erased type imports.
  for (const [runtime, seeds] of runtimeSeeds) {
    const seen = new Set(seeds);
    const pending = [...seeds];
    for (let index = 0; index < pending.length; index++) {
      for (const edge of imports.get(pending[index]) ?? []) {
        if (edge.targetRuntime && edge.targetRuntime !== runtime) {
          reportFinding(edge, runtime === 'browser' ? 'browser-to-node' : 'node-to-browser');
        } else if (imports.has(edge.target) && !isFixture(edge.target) && !seen.has(edge.target)) {
          pending.push(edge.target);
          seen.add(edge.target);
        }
      }
    }
  }
  return results.sort((a, b) => a.from.localeCompare(b.from) || a.line - b.line || a.column - b.column
    || a.rule.localeCompare(b.rule) || a.specifier.localeCompare(b.specifier));
}

function report(edges) {
  const lines = [];
  const counts = new Map();
  for (const { from, line, column, specifier, target, rule, kind, typeOnly } of edges) {
    lines.push(`${from}:${line}:${column} → ${specifier} → ${target ?? specifier} [${rule}, ${kind}${typeOnly ? ', type-only' : ''}]`);
    counts.set(rule, (counts.get(rule) ?? 0) + 1);
  }
  lines.push('', `${edges.length} boundary findings`);
  for (const rule of [...counts.keys()].sort()) lines.push(`  ${rule}: ${counts.get(rule)}`);
  return lines.join('\n').trimStart() + '\n';
}

// Normalize occurrences rather than line/column numbers. A moved source, changed
// spelling, or different resolved target is a new finding, even at the same count.
function occurrences(edges) {
  const counts = new Map();
  for (const { rule, from, specifier, target, kind, typeOnly } of edges) {
    const key = JSON.stringify([rule, from, specifier, target ?? specifier, kind, Boolean(typeOnly)]);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

function snapshot(counts) {
  return '[\n' + [...counts.keys()].sort().map(key => `  ${key.slice(0, -1)},${counts.get(key)}]`).join(',\n') + '\n]\n';
}

function readSnapshot(file) {
  const rows = JSON.parse(readFileSync(file, 'utf8'));
  if (!Array.isArray(rows)) throw new Error(`${file}: expected a snapshot array`);
  const counts = new Map();
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== 7 || !row.slice(0, 5).every(item => typeof item === 'string')
      || typeof row[5] !== 'boolean' || !Number.isSafeInteger(row[6]) || row[6] < 1) {
      throw new Error(`${file}: invalid allowance ${JSON.stringify(row)}`);
    }
    const key = JSON.stringify(row.slice(0, 6));
    if (counts.has(key)) throw new Error(`${file}: duplicate allowance ${key}`);
    counts.set(key, row[6]);
  }
  return counts;
}

function checkAllowances(found, allowances, base) {
  const problems = [];
  const describe = key => {
    const [rule, from, specifier, target] = JSON.parse(key);
    return `${from} → ${specifier} → ${target} [${rule}]`;
  };
  for (const [key, count] of found) {
    const allowed = allowances.get(key) ?? 0;
    if (count > allowed) problems.push(`New finding: ${describe(key)} (${allowed} allowed, ${count} found)`);
  }
  for (const [key, allowed] of allowances) {
    const count = found.get(key) ?? 0;
    if (count < allowed) problems.push(`Stale allowance: ${describe(key)} (${allowed} allowed, ${count} found)`);
    const previous = base?.get(key) ?? 0;
    if (base && allowed > previous) problems.push(`Allowance grew versus base: ${describe(key)} (${previous} → ${allowed})`);
  }
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values: { strict, snapshot: printSnapshot, 'check-baseline': checkBaseline, against, root } } = parseArgs({
    options: { strict: { type: 'boolean' }, snapshot: { type: 'boolean' }, 'check-baseline': { type: 'boolean' },
      against: { type: 'string' }, root: { type: 'string', default: process.cwd() } },
  });
  if ([strict, printSnapshot, checkBaseline].filter(Boolean).length > 1 || against && !checkBaseline) {
    throw new Error('Usage: jenzi:boundaries [--strict | --snapshot | --check-baseline [--against <base.json>]] [--root <dir>]');
  }
  const edges = checkBoundaries(root);
  if (printSnapshot) process.stdout.write(snapshot(occurrences(edges)));
  else if (checkBaseline) {
    const allowances = readSnapshot(resolve(root, 'development/scripts/boundaries-allowances.json'));
    const problems = checkAllowances(occurrences(edges), allowances, against && readSnapshot(against));
    if (problems.length) {
      process.stderr.write(problems.join('\n') + '\n');
      process.exitCode = 1;
    } else process.stdout.write(`Boundary check passed with ${edges.length} reviewed findings.\n`);
  } else {
    process.stdout.write(report(edges));
    if (strict) process.exitCode = edges.length ? 1 : 0;
  }
}
