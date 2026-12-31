import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { diffAgainstBaseline } from '@jini-ai/devops/checks/complexity-debt';

const oxlint = fileURLToPath(new URL('./bin/oxlint', import.meta.resolve('oxlint/package.json')));
const path = 'development/hooks-baseline.json';
const hooks = /^react(?:-hooks)?\((rules-of-hooks|exhaustive-deps|set-state-in-effect|exhaustive-effect-dependencies|no-deriving-state-in-effects)\)$/;

export function scanHooks(cwd) {
  const output = execFileSync(process.execPath, [oxlint, '-c', '.oxlintrc.json', '-f', 'json'], {
    cwd, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
  });
  const sources = new Map();
  const findings = [];
  for (const { code, filename: file, message, labels } of JSON.parse(output).diagnostics) {
    const rule = hooks.exec(code)?.[1];
    if (!rule) continue;
    if (!sources.has(file)) sources.set(file, readFileSync(join(cwd, file), 'utf8').split('\n'));
    const line = labels[0].span.line;
    // Several effects in one file can have the same message. Keep source text out of the ledger.
    const site = createHash('sha256').update(sources.get(file)[line - 1].trim()).digest('hex').slice(0, 16);
    const details = labels.map(item => item.label).filter(Boolean).sort();
    const reason = [message, ...details, site].join(' | ');
    findings.push({ file, rule, reason, line });
  }
  return findings;
}

if (import.meta.main) {
  const baseline = JSON.parse(readFileSync(path, 'utf8'));
  const { added, removed } = diffAgainstBaseline({ baseline, current: scanHooks(process.cwd()) });
  for (const { file, line, rule, reason } of added) console.error(`${file}:${line} react/${rule} ${reason}`);
  for (const { file, rule, reason } of removed) console.log(`Shrink ${path} — remove ${file} react/${rule} ${reason}`);
  if (added.length) process.exitCode = 1;
}
