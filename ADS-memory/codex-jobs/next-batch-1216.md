# Next Codex batch (collecting; owner 12-16: send only after the iPhone cloud run works)

Follow RULES-every-job.md. No local tsc, typecheck or recursive builds; use tsrs + scoped oxlint only, full checks in CI.

## 1. Independent check: unnecessary restrictions Jenzi adds on top of Expo, npm, Vite and Vue
An Opus agent removed Jenzi's home-made gatekeepers on 12-16 (commits a46860f..22a4793 and after on
jenzi/real-ai-evals-1211; audit list in ADS-memory/bugs-open-1215.md "Gatekeeper audit"). Do not trust that list.
Search the whole Jenzi codebase yourself, including code written by Codex, Savant, Claude and other agents, for
any rule that refuses, filters, pins, overwrites, caps or allowlists what an app may do. Examples: import or
package allowlists, fixed version pins, path regexes, file or size caps, scaffold files that overwrite the app's
own, platform-only branches, hard-coded engine or model lists, timeouts that kill working turns.
For each one, report: file:line, what it blocks, who decides instead (Expo, Metro, npm, Vite, Vue, the OS), and
KEEP or REMOVE. Keep only real safety rules: secrets and credentials, login and local access, approval before
publishing, sending, spending or deleting, and sandbox boundaries. For each REMOVE, write a failing test showing
the false block, remove the rule, and show the test pass. Rules that live in Jini go to the Jini inbox, not a Jenzi workaround.

## 2. App version history keeps only the current version
See ADS-memory/TASKS.md (12-15, for Codex).
