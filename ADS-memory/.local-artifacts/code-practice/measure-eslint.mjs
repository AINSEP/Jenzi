/** Read-only measurement. Run from Jenzi's root with sibling Jini installed. */
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { relative, resolve } from 'node:path';

const fromJini = createRequire(resolve('../Jini/package.json'));
const { ESLint } = fromJini('eslint');
const { builtinRules } = fromJini('eslint/use-at-your-own-risk');
const sonarjs = fromJini('eslint-plugin-sonarjs');
const { parser } = fromJini('typescript-eslint');

const extensions = /\.[cm]?[jt]sx?$/;
const roots = ['apps', 'features', 'packages', 'examples'];
const excludedPath = /(?:^|\/)(?:__tests__|__mocks__|__measurements__|e2e|test|tests|fixtures|mocks|node_modules|dist|build|\.build|coverage|vendor|staging|release|release-verify|generated|migrations)(?:\/|$)|\.(?:test|spec|d)\.[cm]?[jt]sx?$|\.generated\.[cm]?[jt]sx?$/;
const vendored = new Set(['apps/shell/server/assets/vue/vue.runtime.esm-browser.prod.js']);
const tracked = execFileSync('git', ['ls-files', '-z', '--', ...roots], { encoding: 'utf8' }).split('\0');
const files = tracked.filter(path => extensions.test(path) && !excludedPath.test(path) && !vendored.has(path));
const selectors = 'FunctionDeclaration, FunctionExpression, ArrowFunctionExpression';

// The Tovu template specifies the contract but the supplied ESLint refs don't
// implement it. This report-only rule checks executable signatures, not callsites.
const argsShape = {
  meta: { schema: [], messages: { shape: 'Expected (required, optional = {}) for a multi-argument function ({{count}} parameters).' } },
  create(context) {
    const hasIncompatibleMembers = (param, wantOptional) => {
      const annotation = param.typeAnnotation?.typeAnnotation;
      return annotation?.type === 'TSTypeLiteral' && annotation.members.some(member =>
        ['TSPropertySignature', 'TSMethodSignature'].includes(member.type) && Boolean(member.optional) !== wantOptional);
    };
    const objectParam = param => {
      if (param?.type === 'ObjectPattern') return true;
      if (param?.type !== 'Identifier' || param.optional) return false;
      const annotation = param.typeAnnotation?.typeAnnotation;
      return !annotation || ['TSTypeLiteral', 'TSTypeReference', 'TSIntersectionType', 'TSMappedType', 'TSIndexedAccessType'].includes(annotation.type);
    };
    const namedThis = param => param.type === 'Identifier' && param.name === 'this';
    const compatible = ([required, optional], count) => count === 2
      && objectParam(required) && !hasIncompatibleMembers(required, false)
      && (required.type !== 'ObjectPattern' || required.properties.every(prop => prop.type !== 'Property' || prop.value.type !== 'AssignmentPattern'))
      && optional.type === 'AssignmentPattern' && objectParam(optional.left)
      && !hasIncompatibleMembers(optional.left, true)
      && optional.right.type === 'ObjectExpression' && optional.right.properties.length === 0;
    return { [selectors](node) {
      const params = node.params.filter(param => !namedThis(param));
      if (params.length < 2 || compatible(params, params.length)) return;
      context.report({ node, loc: params[0].loc, messageId: 'shape', data: { count: params.length } });
    } };
  },
};

const eslint = new ESLint({
  cwd: process.cwd(), overrideConfigFile: true, allowInlineConfig: false,
  overrideConfig: [{
    files: ['**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}'],
    languageOptions: { parser, parserOptions: { ecmaFeatures: { jsx: true } } },
    plugins: { sonarjs, measurement: { rules: { 'lines-over-80': builtinRules.get('max-lines-per-function'), 'args-shape': argsShape } } },
    rules: {
      'max-lines-per-function': ['warn', { max: 50, skipBlankLines: true, skipComments: true }],
      'measurement/lines-over-80': ['error', { max: 80, skipBlankLines: true, skipComments: true }],
      complexity: ['error', 10],
      'sonarjs/cognitive-complexity': ['error', 10],
      'max-depth': ['error', 3],
      'measurement/args-shape': 'warn',
    },
  }],
});
const results = await eslint.lintFiles(files);
const measured = results.map(result => ({
  file: relative(process.cwd(), result.filePath),
  findings: result.messages.map(({ ruleId, fatal, line, column, severity, message }) => {
    if (fatal || !ruleId) throw new Error(`${result.filePath}:${line}: ${message}`);
    return { ruleId, line, column, severity, message };
  }),
})).sort((a, b) => a.file.localeCompare(b.file, 'en'));
if (measured.length !== files.length) throw new Error(`ESLint measured ${measured.length}/${files.length} paths`);
console.log(JSON.stringify({
  revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  eslint: ESLint.version,
  sonarjs: fromJini('eslint-plugin-sonarjs/package.json').version,
  typescriptEslint: fromJini('typescript-eslint/package.json').version,
  measured,
}));
