# Full specs for the Jini gaps Jini skipped (2026-12-19)
Read overnight-common-1218.md first. This job reads code and writes ONE file; change no source.
Input: `ADS-memory/codex-jobs/jini-gaps-skipped-1219-input.md` (Jini PRs #204/#205 bodies, with each skip reason) and the "Jini gaps for jini-98" list in `ADS-memory/reports/overnight-e-1219-report.md` (on branch jenzi/cloud-e2-1219; use the Numbering section at the end of the input file, not bullet order). Also read the row details in `ADS-memory/reports/jini-capabilities-check-1218.md`, `jini-swaps-1218-report.md`, `hand-rolled-vs-jini-1217.md`, `jini-copies-audit-1216.md`, `jini-extraction-specs-1218.md`.
For every item the input marks Skipped (A2 A3 A4 A6 A7 A8 B1 B4 B5 B6 B7 B9, plus any other skipped row), write in `ADS-memory/reports/jini-gap-specs-1219.md`:
- the exact Jenzi file:line it would replace (verify by reading the file now);
- the API shape Jenzi expects (TypeScript signature);
- state and lifetime rules: who issues IDs, when they end, retry, atomicity, errors;
- one acceptance test (name + steps + expected result);
- answers to the skip reason, point by point;
- mark **DECISION (security/protocol)** where it is a policy call, with the options and Jenzi's preferred one.
A3: name the replay component and the exact pin (grep package.json, pnpm patches, .pnpmfile.cjs, lockfile). B9: name the migration ID and source schema, or say plainly none exists in Jenzi and drop it.
If an item turns out to need nothing from Jini, say "withdraw" and why. Commit the report only.
