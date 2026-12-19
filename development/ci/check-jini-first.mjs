#!/usr/bin/env node
// Jini-first placement check (owner rule 12-19): generic code belongs in Jini; Jenzi keeps product glue.
// Scans lines ADDED in apps/** and features/** since --base and fails when a line matches a generic
// pattern that a Jini entry point already covers, unless that file imports the entry point or carries
// a reviewed `jini-first: glue — <reason>` marker. With PR_BODY set, it also requires a "Jini check:" line.
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';

export const RULES = [
  { id: 'voice', jini: '@jini-ai/voice', re: /\b(getUserMedia|MediaRecorder|SpeechRecognition|webkitSpeechRecognition|push[-_ ]?to[-_ ]?talk)\b/i },
  { id: 'process-usage', jini: '@jini-ai/platform/process', re: /(['"`]ps['"`]\s*,|\bps\s+-[A-Za-z]*o\b|\bcputime\b|\bparseCpuTime\b|\/proc\/\d*\/?stat)/ },
  { id: 'package-lock', jini: '@jini-ai/devops/checks/package-lock', re: /(package-lock\.json|lockfileVersion)/ },
  { id: 'line-diff', jini: '@jini-ai/ui (revision-review) / Jini gap', re: /\b(longest\s*common\s*subsequence|lcs\s*\[|diffLines|sideBySide)\b/i },
  { id: 'scheduler', jini: '@jini-ai/daemon/scheduler, @jini-ai/infra/events/outbox', re: /(\bcron\b|\bsetInterval\s*\(|\bnode-cron\b|\bschedule(Job|r)\b)/i },
  { id: 'csv-xlsx', jini: 'Jini gap (spreadsheet/CSV) — spec it, do not build here', re: /(\bpapaparse\b|\bxlsx\b|\.split\(\s*['"],['"]\s*\)|text\/csv|\bparseCsv\b)/i },
  { id: 'connector', jini: '@jini-ai/mcp + @jini-ai/cms connectors', re: /(hooks\.slack\.com|slack\.com\/api|gmail\.googleapis|api\.notion\.com|googleapis\.com\/calendar)/i },
  { id: 'body-limit', jini: '@jini-ai/http-kit/node-bridge readBoundedBody', re: /(content-length['"]\]\s*[><]|req\.on\(\s*['"]data['"])/i },
];

const SCOPE = /^(apps|features)\/.+\.(m?[jt]sx?|cjs)$/;
const SKIP = /(\/e2e\/|\/__tests__\/|\.test\.|\.spec\.|\/node_modules\/|\/dist\/)/;
const GLUE = /jini-first:\s*glue\s*[—-]\s*\S/;

function git(args) { return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 << 20 }); }

/** Parse `git diff -U0` into { file, line, text } for every added line. */
export function addedLines(diff) {
  const out = []; let file = null; let line = 0;
  for (const raw of diff.split('\n')) {
    if (raw.startsWith('+++ ')) { file = raw.slice(4).replace(/^b\//, ''); continue; }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(raw);
    if (hunk) { line = Number(hunk[1]); continue; }
    if (raw.startsWith('+') && file) out.push({ file, line: line++, text: raw.slice(1) });
  }
  return out;
}

/** Return findings for added lines; `read(file)` gives the file's current text. */
export function findings(lines, read) {
  const hits = [];
  for (const { file, line, text } of lines) {
    if (!SCOPE.test(file) || SKIP.test(file) || /^\s*(\/\/|\/\*|\*|#)/.test(text)) continue;
    const body = read(file);
    if (GLUE.test(body)) continue;
    for (const rule of RULES) {
      if (rule.re.test(text) && !body.includes(rule.jini.split(' ')[0])) hits.push({ file, line, rule, text: text.trim() });
    }
  }
  return hits;
}

function main() {
  const i = process.argv.indexOf('--base');
  const base = i > 0 ? process.argv[i + 1] : git(['merge-base', 'HEAD', 'origin/main']).trim();
  const lines = addedLines(git(['diff', '-U0', '--no-color', base, '--', 'apps', 'features']));
  const read = file => (existsSync(file) ? readFileSync(file, 'utf8') : '');
  const hits = findings(lines, read);
  for (const h of hits) console.log(`${h.file}:${h.line} [${h.rule.id}] use ${h.rule.jini} — ${h.text.slice(0, 120)}`);
  const body = process.env.PR_BODY;
  const noPrLine = body !== undefined && !/^Jini check:\s*\S/m.test(body);
  if (noPrLine) console.log('PR body has no "Jini check:" line (what Jini entry points you used, or the gap specs you filed).');
  if (hits.length || noPrLine) {
    console.log(`jini-first: ${hits.length} generic line(s) built in the app. Import the Jini entry point, or stop and file a gap spec. Real product glue: add \`// jini-first: glue — <reason>\` and say why in the PR.`);
    process.exit(1);
  }
  console.log(`jini-first: ok (${lines.length} added lines checked)`);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
