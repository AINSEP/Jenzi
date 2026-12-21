# Five-voice debate, 2026-12-19 (owner-ordered)
Read-only. Do NOT change files, open PRs or run tests, tsc or eslint. Repo: AINSEP/Jenzi, branch jenzi/real-ai-evals-1211. Jenzi is a vibe-coding app (React web plus Expo phone apps) built on the Jini packages (@jini-ai/*). Rules that bind every answer: reuse Jini before writing code; Orc-BASH layering (logic kept out of UI so web and phone share it); no home-made security layers; Jini roots are fixed in Jini, not patched in Jenzi.

For each question, give: your pick (one option or your own), the 2-3 strongest reasons with file:line evidence you checked yourself, the biggest risk of your pick, and what would change your mind. Under 500 words in all.

## Q1. Images and other binary files in phone apps (bug #27)
The AI says it can't put images into a phone app, and it is right. `isEditableSourcePath` accepts only text assets; the workspace source contract (apps/shell/src/shared/contracts.ts) carries strings; `phoneMirror` (features/preview/src/server/phone-sync.ts, expo-phone.ts) mirrors that text snapshot. Jini's installed `@jini-ai/vibecoding/node` exposes a byte-backed `openFileTreeProject`. The December 18 phone-image investigation is recorded in the private lessons tracker (JPL). Jini C1/C2 (bounded byte body reader, raw stdout bytes) publish with Jini 0.7.29.
Options:
A. Adopt Jini's byte-backed openFileTreeProject as the workspace store, so binaries flow through revisions, staging, phone sync, refresh and export.
B. Keep the text source store, and add a separate revisioned asset store (bytes plus hash) that phone sync and export read.
C. Keep it text-only: the AI adds images only through Design/upload tools that write assets outside source, and the guidance says so.
D. Your own.

## Q2. Splitting apps/shell/server/project-tools.ts
It is now 1,420 lines (1,135 when PR #10 split it by tool group into catalog/agent/confirmation/registrations/phone). PR #10 is closed and stale; review: /Users/la/Programming/.artifacts/savant-cloud/reviews-1216/tovu-sanaa-jenzi.md line 3 (genuine move, but the base has since changed catalog, agent, confirmation, registrations and phone code). Pending Jini swaps (Jini #209/#210/#213, publishing with 0.7.29) will replace some Jenzi code in this area; see the historical Jenzi backlog (current in JPL) lines naming #209/#210/#213.
Options:
A. Redo the split by tool group now, fresh on today's file.
B. Do the Jini swaps first, then split what is left.
C. Split by layer instead (schemas/catalog, handlers, confirmation/policy, wiring), not by tool group.
D. Don't split; it is cohesive enough.
E. Your own.
