export const generatedCheckPath = 'check-generated.mjs';

// jini-first: glue — select the exported React source roots and report the shared analyzer's findings.
// Jenzi runs these same bytes on a saved web app, so a finding never waits until after export.
export const generatedChecker = `import { globSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { checkGeneratedApp } from '@jini-ai/devops/generated-app-checks';

const roots = ['web/src', 'src', 'core', 'server'];
const paths = roots.flatMap(root => globSync(root + '/**/*.{js,jsx,ts,tsx,mjs,cjs,mts,cts}', {
  exclude: ['**/node_modules', '**/__tests__', '**/node_modules/**', '**/__tests__/**'],
})).sort();

function readSource(path) {
  // A standalone checkout may contain links. Never read through one.
  if (realpathSync(path) !== resolve(path) || !statSync(path).isFile()) {
    throw new Error('Expected a regular source file: ' + path);
  }
  return [path.split(sep).join('/'), readFileSync(path, 'utf8')];
}

// The shared analyzer has no Vite or React types, and reads files without imports as one scope.
// npm run check knows these forms and still reports the real errors among them.
function missingPlatformType({ path, line, rule }, sources) {
  if (path.startsWith('server/')) return false;
  const text = sources[path].split('\\n')[line - 1] ?? '';
  if (rule === 'TS2339') return /\\bimport\\.meta\\.env\\b|\\bthis\\.(?:props|setState)\\b/.test(text);
  if (rule === 'TS2322' || rule === 'TS2741') return /\\.[jt]sx$/.test(path) && /<[A-Za-z]/.test(text);
  return rule === 'TS2393' || rule === 'TS2451';
}

async function runChecks(sources) {
  const checked = Object.entries(sources).filter(([path]) => !/\\.d\\.[cm]?ts$/.test(path));
  const bytes = checked.reduce((total, [, text]) => total + Buffer.byteLength(text), 0);
  // npm run check has no size limit and covers the same rules.
  if (checked.length > 300 || bytes > 2_000_000) return console.log('Generated app checks skipped: over 300 files or 2 MB.');
  const { findings } = await checkGeneratedApp({ sources }, { browser: true });
  const actionable = findings.filter(finding => !missingPlatformType(finding, sources));
  for (const { path, line, severity, rule } of actionable) console.log(path + ':' + line + ' ' + severity + ' ' + rule);
  if (actionable.some(({ severity }) => severity === 'error')) process.exitCode = 1;
  else console.log('Generated app checks passed.');
}

await runChecks(Object.fromEntries(paths.map(readSource)));
`;
