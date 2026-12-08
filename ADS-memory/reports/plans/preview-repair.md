# L392 · Bounded React preview repair (M)

**Decision:** One owner-clicked **Fix it** card in the React Workspace Preview, for a current build failure or a reported runtime error. No automatic calls, retries, or engine switch. Keep the last good preview visible when one exists.

## Reuse checked

- Tovu confirms/skips failed-tool remedies via `../Tovu/apps/website/src/assistant/tool-recovery-preset.ts` and `agent-daemon-port.ts`. Jini's daemon runs a declared remedy and replays the tool inside the active turn. Reuse the confirm/skip pattern, not the replay. No React preview fix found in Tovu admin, desktop, website or docs. Tovu's `apps/website/src/features/pages/tool-host.ts` uses Vibecoding for HTML regions.
- `../Jini/CAPABILITIES.md` lists edits and history. Installed 0.7.8 has `apps/shell/node_modules/@jini-ai/vibecoding/dist/core/history.d.ts` and `dist/node/`. Reuse `openFileTreeProject`, already bound in `apps/shell/server/projects.ts`, with Jenzi's build gate and turn journal. `../Jini/packages/vibecoding/README.md` describes later cuts, not this pin.
- Jini's `@jini-ai/{agent-runtime/dist/providers/tool-loop-verdict.d.ts,daemon/dist/tool-recovery/recovery.d.ts}` under the same `node_modules` cover provider stopping and tool replay. Neither nor `@jini-ai/agentic/dist` provided a preview repair controller. Jenzi-only glue is the card, one-shot intent and chat handoff.

## Build after Claude approval

1. Wire the card in `features/preview/src/react/{preview.tsx,preview.hooks.ts}` and `apps/shell/src/composition/slices/{workspace,preview}.tsx`. Reuse diagnostics (`339796b`, `3b864ed`, `a49b52f`) and `workspace.preview_status` in `apps/shell/server/project-tools.ts`. Offer for the current revision's build error (not a rejected candidate with `revision: null`) or a reported runtime error from its visible preview lease in this shell window.
2. In `apps/shell/src/app/Shell.tsx` and `features/chat/src/react/{hooks.ts,index.tsx}`, reuse Jini `useChatPane.sendPrompt` and scoped `agent.reply`. Start one new chat turn in the current app thread on the selected engine/model, with a fresh engine session and no resume fallback, attachments or subagents. Preserve drafts and refuse while busy. `apps/shell/server/api.ts` validates the typed repair intent against app/window/revision and supplies the redacted diagnostic as data, not instructions or visible chat text. Reuse scoped `workspace.preview_status`, `workspace.read` and build-gated `workspace.write_files` with normal approvals.
3. Consume one attempt atomically at server admission per failure episode, with one active repair per app and a 120-second deadline. Dedupe by revision, phase/kind and normalized diagnostic. Repeated and changed repair errors both stop, even on a repair-created revision. Only an independent source change and fresh failure rearm. Clear on successful build and a matching shown frame with no startup error during bounded observation. An unobserved frame is unverified. Never launch from a preview event.
4. Reuse `apps/shell/server/turn-changes.ts` and Workspace Diff/Undo (`apps/shell/src/features/workspace/index.tsx`) for the repair-turn checkpoint, including conflict checks and native-edit confirmation. If restoring the prior draft fails the build gate, leave repaired source untouched and make prior bytes available in Diff. No new history, automatic rollback or build bypass.

## Red → green E2E

Add `apps/shell/e2e/preview-repair.test.mjs` using `action-fixture.mjs` and `fixtures/claude.mjs`. Trigger the scripted engine via the actual card. Save and build the deliberate missing import from `preview-build-recovery.test.mjs`. Reuse the throwing React/window fixture from `preview-status.test.mjs`.

- **“Fix it repairs a saved React build error with one scripted turn”** — Red after the compiler rejects the fixture, because Fix it is absent. Green confirms no launch before click, exactly one launch on click, the scoped diagnostic/status and source-tool calls, successful frame, and stale alert cleared.
- **“Fix it repairs only the current window’s React runtime error and Undo restores its checkpoint”** — Red when the reporting window has no action. Green keeps the other window out of scope, shows the repaired revision, and Undo restores original file bytes through the normal build gate. Also assert a concurrent owner edit blocks Undo without writing.
- **“Fix it consumes repeated clicks and stops after the same or a new repair error”** — Red on missing action/admission. Green runs scripted repeated and changed-error variants, asserts one launch and no automatic follow-up on refresh or navigation, then verifies a new independent revision can rearm. Include a stale-offer rejection before engine launch.
- **“Undo of a repair never overwrites the last working build with an invalid draft”** — Red on missing repair path. Green verifies the prior broken bytes in Diff, a build-gated Undo refusal, and the repaired source/frame unchanged.

Run only these named cases after approval, on a dedicated non-owner port range and repo-local scratch, never the existing fixed-port fixture as-is. Record the actual pre-fix failures and the same cases passing. Nothing executed for this plan.

**Risk:** A loaded frame with no early error is not proof of ongoing runtime health. Never count a stale last-good frame as repair success.

**Questions for Tovu:** Is there a shipped preview-failure-to-new-app-turn binding outside the searched admin, desktop, website and docs? If so, which file owns the one-shot intent?

**Owner question:** Is the existing build-safe Undo behavior enough for broken drafts? An explicit “restore broken draft for editing” is a separate cut if wanted.

**Handoff:** Claude approves or cuts scope, then Codex writes the reproductions first. L392 stays open.

## Coordinator review (2026-12-08): APPROVED with cuts
- Owner question answered by default: build-safe Undo is enough. No "restore broken draft for editing" path.
- Keep repair admission simple: one attempt per failure episode, one active repair per app, dedupe on revision + normalized diagnostic. Drop the 120-second deadline unless a test needs it; reuse the existing turn timeout.
- The four named E2E cases stand. Ports 5670–5679, heavy.lock, repo-local scratch.
- The card copies Jini/Tovu alert + button styling (Tovu tool-recovery confirm/skip look), never home-made UI.
