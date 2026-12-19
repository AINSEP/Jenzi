# Coordinator (Claude Opus 5.5), written before reading the other voices

## Q1: D. Jini adds byte writes; Jenzi then widens its paths and phone sync
- Jenzi already uses Jini's store. `apps/shell/server/projects.ts:9,191` opens `openFileTreeProject`, so option A is mostly already done.
- That store reads bytes (`ProjectCandidate.readBytes`, vibecoding 0.7.12 `dist/core/project.d.ts:29-33`), but it can only write text. `FileChange` create and replace carry `content: string` (`project.d.ts:6-17`), so a binary can't go through a revision, undo or staging. This root is in Jini: a one-line spec for a `bytes: Uint8Array` variant on create and replace.
- After that, Jenzi widens `isEditableSourcePath` to image and font kinds and mirrors bytes in `features/preview/src/server/phone-sync.ts`. Its contracts carry a hash plus a byte endpoint, never base64 in JSON.
- Why not B: a second store would duplicate revisions, undo and export. Why not C: the owner wants images in phone apps, and C only rewrites the AI's excuse.
- Biggest risk: a Jini release cycle before Jenzi can ship the fix.
- Would change my mind: Jini says byte writes don't fit its revision model. Then B, but built on Jini's history primitives.

## Q2: B, then A. Swaps first, then redo the split by tool group, fresh
- The file has grown from 1,135 to 1,420 lines since PR #10. The review (`reviews-1216/tovu-sanaa-jenzi.md:3`) found the tool-group cut sound; it failed only from drift. Redoing it fresh avoids the rebase.
- Jini 0.7.29 publishes today with the #209, #210 and #213 swaps. Splitting first would make each swap land in a new file, and the two would collide twice.
- Group beats layer: each tool's schema, handler and confirmation change together, so a layer split spreads one tool across 3-4 files.
- Biggest risk: the swaps slip, and the file keeps growing in the meantime.
- Would change my mind: the swaps barely touch `project-tools.ts`. Then do A now.
