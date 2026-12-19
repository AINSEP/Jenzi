import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { replay } from './trace.mjs';

export function failureStatus(item, engine, message) {
  return engine === 'codex' && item.turns.some(t => t.repair) &&
    /unknown configuration field `features\.skills`/.test(message) ? 'blocked-on-jini' : 'fail';
}

export function suiteSummary(dir, run) {
  const totals = { pass: 0, fail: 0, unverified: 0 };
  for (const item of run.cases) totals[item.status]++;
  const lines = [
    '# ' + run.scenario, '',
    `Passed ${totals.pass} · Failed ${totals.fail} · Unverified ${totals.unverified}`, '',
    '| Case | Status | Seconds | Turns attempted |', '| --- | --- | ---: | ---: |',
    ...run.cases.map(item => `| ${item.id} | ${item.status} | ${(item.ms / 1000).toFixed(1)} | ${item.turns} |`),
  ];
  writeFileSync(join(dir, 'suite-summary.md'), lines.join('\n') + '\n');
}

export function report(dir, run, result) {
  writeFileSync(join(dir, 'result.json'), JSON.stringify(run, null, 2) + '\n');
  const lines = [`# ${run.scenario} · ${run.engine}`, '', `Trace · \`${run.trace}\``, ''];
  for (const c of run.cases) {
    const actual = c.runs.map(r => r.agent_id + '/' + r.model).join(' → ') || 'no traced model';
    lines.push(`- **${c.status}** ${c.id} · ${(c.ms / 1000).toFixed(1)}s · ${actual}`,
      ...[...c.evidence, ...c.warnings.map(note => 'Warning · ' + note), ...(c.unverified ?? []).map(note => 'Unverified · ' + note), ...(c.cleanupErrors ?? []).map(note => 'Cleanup · ' + note), ...c.incidents, c.error?.split('\n')[0]].filter(Boolean).map(note => '  - ' + note));
  }
  writeFileSync(join(dir, 'report.md'), lines.join('\n') + '\n');
  console.log(result.id, result.status, result.ms + 'ms', ...result.evidence);
  if (result.status !== 'pass') {
    console.error(result.error ?? result.unverified?.join('\n'), '\nTrace:', run.trace);
    for (const id of result.incidents) console.error(replay(run.trace, id));
    if (!result.incidents.length && result.runs.length) console.error(replay(run.trace, null, result.runs.at(-1).trace_id));
  }
}
