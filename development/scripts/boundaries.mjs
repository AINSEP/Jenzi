import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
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

function featureOwner(file, absolute, packages) {
  if (file.split('/').includes('node_modules')) return undefined;
  const pkg = packages.find(({ path }) => contains(path, absolute));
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
    if (!node || !ts.isStringLiteralLike(node)) return;
    const { line, character } = ast.getLineAndCharacterOfPosition(node.getStart(ast));
    references.push({ specifier: node.text, kind, typeOnly: Boolean(typeOnly), line: line + 1, column: character + 1 });
  }
  function visit(node) {
    if (ts.isImportDeclaration(node)) {
      const { importClause: clause } = node;
      add(node.moduleSpecifier, 'import', clause?.isTypeOnly || (!clause?.name && allTypeBindings(clause?.namedBindings)));
    } else if (ts.isExportDeclaration(node)) {
      const clause = node.exportClause;
      add(node.moduleSpecifier, 're-export', node.isTypeOnly || (clause && ts.isNamedExports(clause)
        && clause.elements.length > 0 && clause.elements.every(element => element.isTypeOnly)));
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      add(node.argument.literal, 'import type query', true);
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      add(node.moduleReference.expression, 'import equals', node.isTypeOnly);
    } else if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) add(node.arguments[0], 'dynamic import');
      if (ts.isIdentifier(node.expression) && node.expression.text === 'require') add(node.arguments[0], 'require');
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

export function checkBoundaries(root = process.cwd()) {
  root = realpathSync(root);
  const packages = workspacePackages(root);
  const features = packages.filter(pkg => pkg.kind === 'feature');
  const roots = [resolve(root, renderer), resolve(root, server), ...features.map(pkg => pkg.path)];
  const files = [...new Set(roots.flatMap(directory => [...sourceFiles(directory)]))].sort();
  const toLocal = absolute => relative(root, absolute).split(sep).join('/');
  const resolveModule = moduleResolver(root);
  const edges = [];
  for (const absolute of files) {
    const from = toLocal(absolute);
    const sourceOwner = featureOwner(from, absolute, packages);
    if (!sourceOwner) continue;
    for (const reference of moduleReferences(from, readFileSync(absolute, 'utf8'))) {
      const resolved = resolveModule(reference, absolute);
      const target = resolved && toLocal(resolved);
      const resolvedOwner = resolved && contains(root, resolved) && featureOwner(target, resolved, packages);
      // Keep named workspace feature references visible even before pnpm links exist.
      const named = features.find(pkg => reference.specifier === pkg.name || reference.specifier.startsWith(pkg.name + '/'));
      const targetOwner = resolvedOwner || named?.name;
      if (!targetOwner || targetOwner === sourceOwner) continue;
      edges.push({ from, ...reference, sourceOwner, targetOwner, target: resolvedOwner ? target : toLocal(named.path) });
    }
  }
  return edges;
}

function report(edges) {
  const lines = [];
  const counts = new Map();
  for (const { from, line, column, specifier, target, sourceOwner, targetOwner, kind, typeOnly } of edges) {
    lines.push(`${from}:${line}:${column} → ${specifier} → ${target} [feature-to-feature, ${kind}${typeOnly ? ', type-only' : ''}]`);
    const pair = `${sourceOwner} → ${targetOwner}`;
    counts.set(pair, (counts.get(pair) ?? 0) + 1);
  }
  lines.push('', `${edges.length} cross-feature import site${edges.length === 1 ? '' : 's'}`);
  for (const pair of [...counts.keys()].sort()) lines.push(`  ${pair}: ${counts.get(pair)}`);
  return lines.join('\n').trimStart() + '\n';
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 1 || args[0] !== '--strict')) throw new Error('Usage: jenzi:boundaries [--strict]');
  const strict = args[0] === '--strict';
  const edges = checkBoundaries();
  const output = report(edges);
  process.stdout.write(output);
  // Do not wire strict mode into any gate during Step 0, or let it replace the reviewed baseline.
  if (strict) process.exitCode = edges.length ? 1 : 0;
  else writeFileSync('development/scripts/boundaries-baseline.txt', output);
}
