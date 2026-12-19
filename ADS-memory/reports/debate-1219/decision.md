# Decision, 2026-12-19: five-voice debate (owner-ordered)
Voices: Gemini Neon (High) via agy; Codex gpt-6.3-astra (cloud); Claude Opus 5.5 subagent; Claude Sonnet 5.5 subagent; Coordinator (Opus 5.5, written first). Each answer is in this folder. The three-model gate is met (Claude, Codex and Neon agree on both picks).

## Q1, images in phone apps (#27): fix in Jini, then widen Jenzi. 4 of 5 voices
- Shared fact, checked by every voice: Jenzi already uses Jini's `openFileTreeProject` (projects.ts:9,191). The lower layers take bytes, but `FileChange` create and replace are `content: string` (vibecoding core/project.ts:7-10).
- Jini spec (to jini-98): a bytes variant for `FileChange` create and replace, with per-kind byte limits and one atomic mixed text-and-binary revision.
- Then in Jenzi: admit image and font kinds with a size cap (contracts.ts:40). `WorkspaceSource` carries `{hash, size}` stubs, read as bytes on demand by phone sync, staging and export. AI text tools stay text-only, and a dedicated asset-import tool uses C1 `readBoundedBytes`.
- Watch: phone-sync.ts:55-62 compares with JSON.stringify as text. Every such place must learn about stubs (Opus).
- Interim: the guidance says images go in only through the Design and upload tools.
- Dissent: Sonnet picked a separate asset store owned by Jini. It switches if Jini adds byte FileChange, which is the spec above. Fallback if Jini declines: B on Jini's digest and store.

## Q2, splitting project-tools.ts: split by layer, now, in small moves. 4 of 5 voices
- Fact that settled it: the #209, #210 and #213 swaps barely touch this file (jini-gap-specs-1219.md:81; -2-1219.md:37), checked by Opus, Astra and Neon. That was my own condition for changing my mind, so I dropped "swaps first".
- Order: (1) catalog and schemas (:55-338, pure); (2) confirmation and authorization policy (:1081-1297); (3) the phone controller (:1298-1400); (4) handlers last (`callFromAgent` :786-1080), with an explicit context object, after the Q1 byte path lands. `createProjectTools` stays the composition root. Every move preserves behaviour, nothing comes back from PR #10, and no new security framework.
- Risk: approval ordering or the one-use undo semantics could shift when policy moves. Every move keeps the existing e2e tests unchanged.
- Starts after the delete-batch job (which edits this file) merges.
