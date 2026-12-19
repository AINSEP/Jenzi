# Full specs for two more Jini gaps (2026-12-19)
Read overnight-common-1218.md first. This job reads code and writes ONE file; change no source.
Same format as `ADS-memory/reports/jini-gap-specs-1219.md` (read it first). Output: `ADS-memory/reports/jini-gap-specs-2-1219.md`.
Gaps (see rows "Design binary bodies" and "Android command wrappers" in `ADS-memory/reports/overnight-e-1219-report.md` on branch jenzi/cloud-e2-1219):
- C1 · One bounded body reader for Node HTTP and local readable bodies that returns raw bytes, answers 413 without destroying the Node response socket, and drains or stops the upload on overflow.
- C2 · A buffered command runner that returns raw stdout bytes (no string decode, no trim) with a byte cap, for Android screenshot PNG capture.
Per item give: the exact Jenzi file:line it replaces (read the file now); the TypeScript API shape; state and lifetime rules (overflow, cancel, timeout, error types, retry); one acceptance test; mark DECISION (security/protocol) where it is a policy call, with options and Jenzi's preference. If Jini already has it (check node_modules/@jini-ai/* dist), say "withdraw" and name the export. Commit the report only.
