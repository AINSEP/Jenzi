// Dev-only check entry. Analyze source as data, without loading app modules or project plugins.
import { spawnSync } from 'node:child_process';
import { globSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { ESLint } from 'eslint';
import parser from '@typescript-eslint/parser';
import sonar from 'eslint-plugin-sonarjs';
import { cruise } from 'dependency-cruiser';

const roots = ['src', 'web/src', 'mobile/src', 'core', 'packages/core', 'apps/web/src', 'apps/mobile/src'];
const paths = roots.flatMap(root => globSync(root + '/**/*.{js,jsx,ts,tsx,mjs,cjs,mts,cts}'))
  .filter(path => !path.split('/').some(part => part === 'node_modules' || part === '__tests__') &&
    statSync(path).isFile()).sort();
if (!paths.length) throw new Error('Save app source before checking code.');
let errors = 0;

function report(path, line, rule, description, warning = false) {
  if (!warning) errors++;
  console.log([path + (line ? ':' + line : ''), warning ? 'warning' : 'error', rule, description].join(' '));
}

async function lint() {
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

// Only local source participates in type lookup. No tsconfig, dependency code or declaration plugins.
function sourceProgram() {
  const options = { allowJs: true, noLib: true, noEmit: true, types: [], strictNullChecks: true,
    jsx: ts.JsxEmit.Preserve, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler };
  const files = new Map(paths.map(path => [resolve(path), readFileSync(path, 'utf8')]));
  const host = ts.createCompilerHost(options);
  host.fileExists = file => files.has(resolve(file));
  host.readFile = file => files.get(resolve(file));
  host.getSourceFile = (file, target) => host.fileExists(file) ? ts.createSourceFile(file, host.readFile(file), target, true) : undefined;
  return ts.createProgram([...files.keys()], options, host);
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
      report(relative(process.cwd(), source.fileName), source.getLineAndCharacterOfPosition(fn.getStart()).line + 1,
        'function-shape', 'Use one required object and at most one optional object. Functions with no inputs are fine.');
    }
  }
}

async function cycles() {
  const { output } = await cruise(paths, {
    tsPreCompilationDeps: true, doNotFollow: { path: '(^|/)node_modules/' },
    includeOnly: { path: '^(?:' + roots.join('|') + ')/' }, outputType: 'json', validate: true,
    ruleSet: { forbidden: [{ name: 'no-circular', severity: 'error', from: {}, to: { circular: true } }] },
  });
  const graph = JSON.parse(output);
  if (!graph.modules.length) throw new Error('Dependency analysis did not inspect any source.');
  for (const issue of graph.summary.violations) report(issue.from, null, issue.rule.name, 'Cycle through ' + issue.to);
}

function oxlint() {
  const bin = join(dirname(fileURLToPath(import.meta.resolve('oxlint/package.json'))), 'bin/oxlint');
  const result = spawnSync(process.execPath, [bin, '--threads=1', '--format=json', '-D', 'no-debugger', ...paths],
    { encoding: 'utf8', timeout: 15_000, maxBuffer: 1024 * 1024 });
  if (result.error || ![0, 1].includes(result.status)) throw new Error('Oxlint did not complete.');
  const { diagnostics } = JSON.parse(result.stdout);
  for (const issue of diagnostics) report(issue.filename, issue.labels?.[0]?.span?.line,
    issue.code ?? 'oxlint', issue.message, issue.severity === 'warning');
  if (result.status !== 0 && !diagnostics.length) throw new Error('Oxlint did not produce a report.');
}

await lint();
checkShape(sourceProgram());
await cycles();
oxlint();
if (errors) process.exitCode = 1;
else console.log('Code checks passed · ' + paths.length + ' source files.');
