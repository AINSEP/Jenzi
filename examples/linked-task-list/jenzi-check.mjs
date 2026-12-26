// Dev-only check entry. Analyze source as data, without loading app modules or project plugins.
import { spawnSync } from 'node:child_process';
import { globSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import ts from 'typescript';

const roots = ['src', 'web/src', 'mobile/src', 'app', 'mobile/app', 'core', 'packages/core', 'apps/web/src', 'apps/mobile/src', 'apps/mobile/app'];
const project = '/project/';
const findingLimit = 20;
let errors = 0;

function sourceFiles() {
  const paths = roots.flatMap(root => globSync(root + '/**/*.{js,jsx,ts,tsx,mjs,cjs,mts,cts}'))
    .map(path => path.split(sep).join('/'))
    .filter(path => !path.split('/').some(part => part === 'node_modules' || part === '__tests__')).sort();
  const files = new Map();
  for (const path of paths) {
    // The standalone entry may run outside Jenzi's already sanitized, symlink-free stage.
    if (path.split('/').some(part => !/^(?!\.)[\w@.()+[\]-]+$/.test(part)) || realpathSync(path) !== resolve(path)) {
      throw new Error('Unsafe source path.');
    }
    if (statSync(path).isFile()) files.set(project + path, readFileSync(path, 'utf8'));
  }
  return files;
}

function report(path, line, rule, description, warning = false) {
  if (!warning) errors++;
  console.log([path + (line ? ':' + line : ''), warning ? 'warning' : 'error', rule, description].join(' '));
}

async function lint(paths) {
  const { ESLint } = await import('eslint');
  const { default: parser } = await import('@typescript-eslint/parser');
  const { default: sonar } = await import('eslint-plugin-sonarjs');
  const engine = new ESLint({
    overrideConfigFile: true, allowInlineConfig: false, ignore: false,
    overrideConfig: [{
      files: ['**/*.{js,jsx,ts,tsx,mjs,cjs,mts,cts}'],
      languageOptions: { parser, parserOptions: { ecmaFeatures: { jsx: true } } },
      plugins: { sonarjs: sonar },
      rules: {
        complexity: ['error', 10],
        'sonarjs/cognitive-complexity': ['error', 10],
        'max-lines-per-function': ['warn', { max: 50, skipBlankLines: true, skipComments: true, IIFEs: true }],
      },
    }],
  });
  for (const file of await engine.lintFiles(paths)) {
    for (const issue of file.messages) report(relative(process.cwd(), file.filePath), issue.line,
      issue.ruleId ?? 'parser', issue.message, issue.severity === 1);
  }
}

// Load only the compiler's fixed ES2022 closure, plus the two browser libs on web.
// A reference in an app file can never supply a lib name to this reader.
function libraries(web) {
  const directory = dirname(fileURLToPath(import.meta.resolve('typescript')));
  const pending = new Set(web ? ['es2022', 'dom', 'dom.iterable'] : ['es2022']);
  const files = new Map();
  for (const name of pending) {
    if (!/^[a-z0-9.]+$/.test(name)) throw new Error('Invalid compiler library.');
    const path = 'lib.' + name + '.d.ts';
    const text = readFileSync(join(directory, path), 'utf8');
    files.set('/lib/' + path, text);
    for (const ref of ts.preProcessFile(text, false).libReferenceDirectives) pending.add(ref.fileName);
  }
  return files;
}

// No default host or filesystem fallback. noLib disables automatic (including triple-slash)
// libraries. The local type pass supplies the trusted libraries explicitly as program roots.
function sourceProgram(files, checkJs = false) {
  const options = { allowJs: true, checkJs, noLib: true, noResolve: true, noEmit: true, skipLibCheck: true,
    types: [], typeRoots: [], strictNullChecks: true, allowImportingTsExtensions: true,
    target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.Preserve, module: ts.ModuleKind.ESNext,
    moduleDetection: checkJs ? ts.ModuleDetectionKind.Force : ts.ModuleDetectionKind.Auto,
    moduleResolution: ts.ModuleResolutionKind.Bundler };
  const host = {
    fileExists: path => files.has(path), readFile: path => files.get(path),
    getCurrentDirectory: () => project, getDefaultLibFileName: () => '/lib/lib.es2022.d.ts',
    getCanonicalFileName: name => name, useCaseSensitiveFileNames: () => true, getNewLine: () => '\n',
    writeFile() { throw new Error('Emission disabled.'); },
    resolveModuleNames(names, from) {
      return names.map(name => {
        if (!/^\.{1,2}\//.test(name)) return;
        const result = ts.resolveModuleName(name, from, options, host).resolvedModule;
        if (result?.resolvedFileName.startsWith(project)) return result;
      });
    },
    getSourceFile(path, target) {
      if (!files.has(path)) return;
      const file = ts.createSourceFile(path, files.get(path), target, true);
      // The pinned compiler records suppressions on the parsed file. Ignore them without
      // rewriting source, changing offsets or mistaking a string for a directive.
      if (checkJs && path.startsWith(project)) {
        file.checkJsDirective = undefined;
        file.commentDirectives = undefined;
      }
      return file;
    },
  };
  return ts.createProgram([...files.keys()], options, host);
}

// The local pass cannot infer a missing host's globals, JSX runtime or package declarations.
// Keep assignment, argument, syntax, missing local import and other source diagnostics.
const unavailableTypes = new Set([
  2304, // Unknown ambient name.
  2503, // Missing namespace from a dependency.
  2552, // Unknown name with a spelling suggestion.
  2580, // Node global without @types/node.
  2584, // DOM global outside a browser face.
  2591, // Node global with an empty "types" list.
  2607, // JSX component base class has no framework props definition.
  2732, // JSON module needs an application loader.
  2874, // JSX factory unavailable.
  2875, // JSX runtime package unavailable.
  7026, // No JSX.IntrinsicElements declaration.
]);

function missingPlatformType(issue) {
  if (unavailableTypes.has(issue.code)) return true;
  if (![2307, 2339, 2322, 2741].includes(issue.code)) return false;
  const token = ts.getTokenAtPosition(issue.file, issue.start);
  if (issue.code === 2307) {
    // External packages and non-code assets are absent by design. Keep broken relative links.
    return !/^\.{1,2}\//.test(token.text) || /\.(?:css|scss|sass|less|svg|png|jpe?g|gif|webp|json|vue)$/i.test(token.text);
  }
  if (issue.code === 2339) {
    const access = token.parent;
    if (!ts.isPropertyAccessExpression(access)) return false;
    if (ts.isMetaProperty(access.expression)) return token.text === 'env'; // Vite ImportMeta.
    return access.expression.kind === ts.SyntaxKind.ThisKeyword && ['props', 'setState'].includes(token.text) &&
      !!ts.findAncestor(access, node => ts.isClassDeclaration(node) && node.heritageClauses?.some(clause =>
        clause.types.some(base => base.expression.getText() === 'Component')));
  }
  // Without JSX.ElementChildrenAttribute, even nested JSX children appear to be missing.
  return !!ts.findAncestor(token, ts.isJsxOpeningElement) &&
    ts.flattenDiagnosticMessageText(issue.messageText, ' ').includes("Property 'children' is missing");
}

function checkFace(sources, web, result) {
  const files = new Map();
  const inspect = [];
  for (const [path, text] of sources) {
    if (/\.d\.[cm]?ts$/i.test(path)) continue;
    const name = path.slice(project.length);
    const browser = /^(?:apps\/)?web\/src\//.test(name) || name.startsWith('src/') && workerData.platform !== 'expo';
    if (browser === web) inspect.push(path);
    // Browser files can import core. Never make their globals available to core or phone code.
    if (browser === web || /^(?:packages\/)?core\//.test(name)) files.set(path, text);
  }
  if (!inspect.length) return;
  for (const [path, text] of libraries(web)) files.set(path, text);
  const program = sourceProgram(files, true);
  if (program.getGlobalDiagnostics().length) throw new Error('Compiler library setup failed.');
  for (const path of inspect) {
    const file = program.getSourceFile(path);
    if (!file) throw new Error('Source file was not checked.');
    for (const issue of [...program.getSyntacticDiagnostics(file), ...program.getSemanticDiagnostics(file)]) {
      if (issue.category !== ts.DiagnosticCategory.Error || missingPlatformType(issue)) continue;
      result.total++;
      if (result.findings.length < findingLimit) result.findings.push({
        path: path.slice(project.length), line: file.getLineAndCharacterOfPosition(issue.start).line + 1, code: issue.code,
      });
    }
  }
}

function localTypes() {
  if (![...workerData.sources.keys()].some(path => !/\.d\.[cm]?ts$/i.test(path))) throw new Error('No source to inspect.');
  const result = { total: 0, findings: [] };
  checkFace(workerData.sources, false, result);
  checkFace(workerData.sources, true, result);
  return result;
}

// An individual type instantiation may not yield. The parent owns the wall-clock cutoff.
function boundedTypes(sources) {
  const platform = process.argv.includes('--platform=expo') ? 'expo' : 'react';
  return new Promise(resolveResult => {
    const worker = new Worker(new URL(import.meta.url), {
      workerData: { sources, platform }, resourceLimits: { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 16 },
    });
    let result;
    const timer = setTimeout(() => { void worker.terminate(); resolveResult(null); }, 20_000);
    worker.once('message', value => { result = value; });
    worker.once('error', () => { result = null; });
    worker.once('exit', code => { clearTimeout(timer); resolveResult(code === 0 ? result : null); });
  });
}

// Never return TypeScript's rendered messages. They can contain source literals and host paths.
const descriptions = {
  2307: 'Check the relative import path.',
  2322: 'The value does not match its declared type.',
  2339: 'This property is missing from the local type.',
  2345: 'The argument does not match the parameter type.',
  2554: 'Check the number of arguments.',
  2741: 'A required property is missing.',
};

async function reportTypes(sources) {
  console.log('Local type check · no dependency types');
  const result = await boundedTypes(sources);
  if (!result) throw new Error('Local type check incomplete.');
  for (const { path, line, code } of result.findings) {
    report(path, line, 'TS' + code, descriptions[code] ?? 'Review this local TypeScript diagnostic.');
  }
  const omitted = result.total - result.findings.length;
  if (omitted) console.log('Local type check · ' + omitted + ' more findings omitted');
}

function objectParameter(checker, param) {
  if (param.dotDotDotToken || ts.isArrayBindingPattern(param.name)) return false;
  if (ts.isObjectBindingPattern(param.name)) return true;
  const type = checker.getNonNullableType(checker.getTypeAtLocation(param));
  return Boolean(type.flags & ts.TypeFlags.Object) && !checker.isArrayType(type) &&
    !checker.isTupleType(type) && !type.getCallSignatures().length;
}

function exportedFunction(checker, symbol) {
  const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
  let node = target.valueDeclaration;
  if (!node) return;
  if (ts.isVariableDeclaration(node)) node = node.initializer;
  else if (ts.isExportAssignment(node)) node = node.expression;
  if (!node) return;
  node = ts.skipOuterExpressions(node);
  if (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node)) return node;
}

function checkShape(program) {
  const checker = program.getTypeChecker();
  const seen = new Set();
  for (const file of program.getSourceFiles()) {
    const module = checker.getSymbolAtLocation(file);
    if (!module) continue;
    for (const symbol of checker.getExportsOfModule(module)) {
      const fn = exportedFunction(checker, symbol);
      if (!fn || seen.has(fn)) continue;
      seen.add(fn);
      const params = fn.parameters;
      if (params.length <= 2 && params.every(param => objectParameter(checker, param)) &&
          (params.length < 2 || params[1].questionToken || params[1].initializer)) continue;
      const source = fn.getSourceFile();
      report(source.fileName.slice(project.length), source.getLineAndCharacterOfPosition(fn.getStart()).line + 1,
        'function-shape', 'Use one required object and at most one optional object. Functions with no inputs are fine.');
    }
  }
}

async function cycles(paths) {
  const { cruise } = await import('dependency-cruiser');
  const { output } = await cruise(paths, {
    tsPreCompilationDeps: true, doNotFollow: { path: '(^|/)node_modules/' },
    includeOnly: { path: '^(?:' + roots.join('|') + ')/' }, outputType: 'json', validate: true,
    ruleSet: { forbidden: [{ name: 'no-circular', severity: 'error', from: {}, to: { circular: true } }] },
  });
  const graph = JSON.parse(output);
  if (!graph.modules.length) throw new Error('Dependency analysis did not inspect any source.');
  for (const issue of graph.summary.violations) report(issue.from, null, issue.rule.name, 'Cycle through ' + issue.to);
}

function oxlint(paths) {
  const bin = join(dirname(fileURLToPath(import.meta.resolve('oxlint/package.json'))), 'bin/oxlint');
  const result = spawnSync(process.execPath, [bin, '--threads=1', '--format=json', '-D', 'no-debugger', ...paths],
    { encoding: 'utf8', timeout: 15_000, maxBuffer: 1024 * 1024 });
  if (result.error || ![0, 1].includes(result.status)) throw new Error('Oxlint did not complete.');
  const { diagnostics } = JSON.parse(result.stdout);
  for (const issue of diagnostics) report(issue.filename, issue.labels?.[0]?.span?.line,
    issue.code ?? 'oxlint', issue.message, issue.severity === 'warning');
  if (result.status !== 0 && !diagnostics.length) throw new Error('Oxlint did not produce a report.');
}

// Layout findings are advice: they never fail the check, so older apps keep working.
const platformImport = /^(?:(?:react-native|react-dom|expo)(?:$|[/-])|@expo\/)/;
const shared = /^(?:packages\/)?core\//;

function lineAt(text, offset) {
  return text.slice(0, offset).split('\n').length;
}

function coreImports(path, text) {
  for (const { fileName, pos } of ts.preProcessFile(text, true, true).importedFiles) {
    if (platformImport.test(fileName)) report(path, lineAt(text, pos), 'core-platform-import',
      'core/ is shared by web and phone. Move the ' + fileName + ' import into a platform adapter.', true);
  }
}

function screenState(path, text) {
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.ES2022, true);
  const visit = node => {
    if (ts.isCallExpression(node) && /^(?:React\.)?use(?:State|Reducer)$/.test(node.expression.getText())) {
      report(path, file.getLineAndCharacterOfPosition(node.getStart()).line + 1, 'screen-state',
        'Move this state into core/<feature>/hooks.ts; the screen only shows it.', true);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
}

function featureHooks(paths) {
  const features = new Set(paths.flatMap(path =>
    path.match(/^((?:packages\/)?core\/(?:src\/)?[^/]+)\/(?:logic|state|orchestrator)\.[jt]s$/)?.[1] ?? []));
  for (const feature of features) {
    if (!paths.some(path => path.startsWith(feature + '/hooks.'))) report(feature, null, 'feature-hooks',
      'Add ' + feature + '/hooks.ts for this feature\'s React state, shared by every screen.', true);
  }
}

function checkLayout(sources) {
  for (const [source, text] of sources) {
    const path = source.slice(project.length);
    if (shared.test(path)) coreImports(path, text);
    else if (/\.[jt]sx$/.test(path) && !/(?:^|\/)hooks\.[jt]sx$/.test(path)) screenState(path, text);
    // main.jsx and App.jsx are the names Jenzi's own starters use.
    if (path.endsWith('.jsx') && !/^(?:(?:web|mobile)\/)?src\/(?:main|App)\.jsx$/.test(path)) report(path, null, 'jsx-file',
      'Write new source as .tsx. If you convert this file, update every import of it.', true);
  }
  featureHooks([...sources.keys()].map(path => path.slice(project.length)));
}

async function runChecks() {
  let sources;
  try {
    sources = sourceFiles();
  } catch {
    console.log('Source discovery incomplete.');
    process.exitCode = 1;
    return;
  }
  if (!sources.size) {
    console.log('Save app source before checking code.');
    process.exitCode = 1;
    return;
  }
  const paths = [...sources.keys()].map(path => path.slice(project.length));
  const checks = [
    ['Local type check', () => reportTypes(sources)],
    ['ESLint', () => lint(paths)],
    // The object-parameter rule still examines source independently, without library declarations.
    ['Function shape check', () => checkShape(sourceProgram(sources))],
    ['Dependency cycle check', () => cycles(paths)],
    ['Oxlint', () => oxlint(paths)],
    ['Layout check', () => checkLayout(sources)],
  ];
  for (const [name, check] of checks) {
    try {
      await check();
    } catch {
      console.log(name + ' incomplete.');
      errors++;
    }
  }
  if (errors) process.exitCode = 1;
  else console.log('Code checks passed · ' + paths.length + ' source files.');
}

if (isMainThread) await runChecks();
else parentPort.postMessage(localTypes());
