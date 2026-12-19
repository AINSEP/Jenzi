# Jenzi vs refreshed Jini capabilities list (12-18)

Sources: the readable list (capabilities-1218-readable.md, all 850 lines), single-name greps in the full index at Jini commit 8e72e62f2, the export maps of the Jini packages installed in Jenzi, and the Jenzi files themselves. Builds on reports/hand-rolled-vs-jini-1217.md. Jenzi has had no commits to apps/ or features/ since that report. Queued items and the hold rule are left out as asked. Media: Jenzi has no media code (the only hit was a CSS mask-image), and ai-providers already uses media-providers/catalog. Nothing to swap there.

## 1. Hand-rolled in Jenzi that Jini already has

Jenzi file:line → Jini entry point → effort → what Jini's version needs first

1. apps/shell/server/local-access.ts → @jini-ai/http-kit/local-access → M → Jini refuses `Origin: null` (local-access-policy.d.ts:34) and has no allowlist fallback. Jenzi's opaque previews need that, so the gap is still open.
2. apps/shell/server/port-plan.ts, apps/shell/desktop.mjs:30-50 → @jini-ai/devops/local-dev createPreviewPortPicker → M → the gap is mostly closed: ordered `ports` and `exactPort` now exist. The shape is bind-with-starter, not claim/release. Jenzi must also add devops as a dependency.
3. apps/shell/desktop.mjs:245-252 (own SIGTERM/SIGINT plus before-quit flow) → @jini-ai/desktop-host/shutdown routeQuitSignals, decideBeforeQuit, createShutdownTracker → S → none. This is new, and the same file already uses routeQuitSignals at ~277.
4. apps/shell/desktop.mjs:76-90 confirmCdp (its own fetch/timeout loop) → @jini-ai/platform/net probeLoopbackHttp → S → none. Jenzi keeps only the target-id match. New.
5. apps/shell/server/turn-changes.ts, reverse-changes.ts (receipt and undo half) → @jini-ai/vibecoding/core turn-change receipts and undoTurnChangeReceipt → M → none. Jini now has unverified/interleaved changes and a compare-before-undo step. Jini lacks the capture side (see 2.2).
6. features/design/src/server/assets.ts:12 boundedBody, plus the binary readers in api.ts and speech.ts → @jini-ai/core/contracts/server readBodyBytes → S → none. This gap from 12-17 is now closed.
7. apps/shell/server/api.ts JSON readers and if-chain router → core/contracts/server readJsonBody with http-kit/node-bridge createNodeDispatcher → L → none.
8. store-publishing approval.ts → @jini-ai/core/gated-mutations → S → none.
9. The six path-containment checks (12-17 row 4) → core/primitives pathContains, platform/fs resolvePathWithin → S → none.
10. chat-runs.ts, chat-history.ts → daemon store/event-log/sqlite, session-coordination, createRunLifecycle → L → none.
11. chat-history-migrations.ts (user_version) → @jini-ai/db/migrate runMigrations → S → none.
12. features/preview/src/server/expo-phone-lan.ts raw spawn → @jini-ai/platform/process → S → none.
13. apps/shell/server/android-driver.ts:15-21 and phone-usb.ts execFile → platform/shell execFileBuffered → S → none.
14. workspace-approvals.ts → @jini-ai/daemon/surface-exchanges → M → Jini has no per-window broadcast.
15. apps/trash registry → platform/fs createDirectoryRegistry, moveDirectoryVerified → M → none.
16. apps/shell/src/shared/preview-errors.mjs regex redaction → @jini-ai/diagnostics/redaction/secrets-only → S → Jini has no redactor that can be serialized into a browser page.

## 2. Generic Jenzi code that should move into Jini

1. features/observability/src/server/log-buffer.ts and log-file.ts → in-memory log ring buffer, rotating log file and tail reader → their own headers say "Generic … belongs in @jini-ai/diagnostics". Jini 0.7.20 still has neither.
2. apps/shell/server/turn-changes.ts (capture side) → snapshots a tree before and after a turn (with a maxTreeBytes cap) and feeds the receipts → every vibe-coding host needs it to use Jini's receipts.
3. apps/shell/src/composition/slices/local-server-worker.ts:1-55 → runs an untrusted fetch handler in a blob Worker inside an opaque iframe. It uses a CSP nonce, blocks importScripts and Worker, talks over MessagePort RPC and caps replies at 64 KB → it is a browser sandbox with no Jenzi logic. Jini's sandbox/node-worker is Node-only.
4. features/ai-providers/src/credentials.ts:18-48 ensureCredentialSchema → rebuilds Jini's own `secrets_vault` table to widen a fixed provider CHECK list → db/secrets-vault should own its schema and migrations and drop the fixed list. Each app now patches a Jini table.
5. features/plugins/src/admin-surfaces-jini078.ts:1-41 → checks plugin admission and does a realpath-contained read for admin-surface files. Its own header says "until Jini exposes the three host seams" → this belongs in @jini-ai/agent-plugins/admin-surfaces.
6. features/design/src/server/assets.ts:23-50 imageHeader → reads PNG and JPEG width and height without decoding pixels → it sits next to core/primitives hasPngSignature and hasJpegSignature, which Jini already has. Jini has no dimension reader.
7. apps/shell/src/shared/preview-errors.mjs → a secret redactor that can be serialized into a page. This pairs with 1.16.

## 3. What in the list is wrong, unclear or missing

1. Empty tables: "Retained families exported from @jini-ai/ui (root)" (lines 477-480), @jini-ai/capability-providers (509-514) and @jini-ai/cms-forms (556-561) have headers but no rows.
2. Wrong "Used by":
   - @jini-ai/plugin-catalog/catalog says "none yet", but Jenzi uses it in agent-guidance.ts and required-guides-live.test.ts.
   - @jini-ai/vibecoding/core lists Jenzi, but Jenzi imports only the RevisionToken type from it.
   - @jini-ai/http-kit root says "Mount Express JSON route packs" and lists Jenzi, but Jenzi runs on raw node:http.
3. Missing from the curated list, so they are only in the full index, although Jenzi uses them a lot:
   - core/errors/reporter (16 uses) and http-kit/node-bridge (9)
   - platform/shell, db/secrets-vault, vibecoding/node
   - desktop-host/electron/windows, desktop-host/electron/memory-sampler
   - admin/react/kit, agent-plugins/admin-surfaces, mcp/federation/hosted
   - ui/resource-monitor, core/errors/route-refusal, plugins/host, core/contracts/execution
4. @jini-ai/ui/settings-dialog (3 Jenzi imports) appears nowhere. Only settings-dialog.css is listed.
5. The platform/process row lists only readFlagValue and process stamps. It does not mention spawnBackgroundProcess, listProcessSnapshots or stopProcesses, which apps use.
6. "Before you build it" has no rows for the things Jenzi rebuilt: local-origin access, preview port picking, log ring buffer, turn receipts, quit signals and loopback probe.
7. The platform section (lines 325-331) lists @jini-ai/file-processor entries. Lines 334-335 list @jini-ai/platform/fs twice.
8. http-kit/local-access says "none yet" but does not say that it refuses `Origin: null`. That refusal is why Jenzi can't adopt it.
9. The local Jini checkout (branch jini/file-tree-ui) and the docs/capabilities-refresh ref still hold the old CAPABILITIES.md. Agents that read the file on disk will see the stale list.
