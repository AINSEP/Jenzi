# Error-path test gaps audit (report only)

Task 11 · audit · 2026-12-16 · no source changes.

Scope: every feature under `features/*` (20 features, `node_modules` excluded). For each feature:
inventory the user-visible failure states in its UI code, record where the UI shows them
(`file:line`), and check whether an e2e (`apps/shell/e2e/*.test.mjs`) or unit
(`features/*/__tests__`) test actually asserts that failure state. Failure-state classes asked
for: network/agent failure, Expo bundle failure, missing CLI, permission denied, shell restart,
plus other surfaced errors (save failed, invalid input, timeout, storage failure, approval denied).

Priority: **H** = common user-visible failure with no test asserting it; **M** = rarer failure, or
partially/indirectly covered; **L** = covered, cosmetic, or intentionally silent.

Method: read every React entry point, hook and component in `features/*/src` (local JSX only;
many screens delegate rendering to `@jini-ai/*` packages, so the local hook that supplies the
message is cited when there is no local JSX). Test coverage was checked by grepping
`apps/shell/e2e/*.test.mjs` and `features/*/__tests__` for the message text, error selectors and
`role="alert"` assertions, then reading the surrounding lines. A test counts only if it asserts
the failure state, not just the happy path or the server-side refusal. High-priority rows were
re-read and line-checked during synthesis.

---

## Coverage summary

| Feature | UI error surfaces found | Asserted by a test | Highest-priority gap |
|---|---|---|---|
| chat | 15 | 4 | Reconnecting / stream loss (H) |
| preview | 15 | 4 | Pop-up blocked (H) |
| design | 11 | 2 | Board load + every write action share one untested alert (H) |
| shipping | 9 | 2 | Cloudflare/GitHub load+save failures (H) |
| store-publishing | 9 | 0 | Status load + key save failures (H) |
| secrets | 8 | 0 | Vault load + save failures (H) |
| apps | 7 | 0 | App list + create failures (H) |
| app-backend | 17 | 5 | Best covered feature; members/records list errors (M) |
| plugins | 12 | 1 | Plugin list failure (H) |
| agent-plugins | 10 | 0 | List failure looks like an empty list (H) |
| ai-providers | 12 | 3 | Key save + live model discovery failures (H) |
| appearance | 12 | 4 | Server rejections on import/export (M) |
| settings | 5 | 0 | All silent/cosmetic (L) |
| sidebar-links | 5 | 1 | Load/save failure notice (M) |
| observability | 8 | 1 | Stop-preview failure (M) |
| integrations | 8 | 1 | Server/probe/permission failures (M) |
| terminal | 7 | 0 | Open failure + shell exit/restart (H) |
| trash | 6 | 1 | Trash load failure (H) |
| voice-input | 5 | 1 (partial) | Mic denied / transcription failure message (M) |
| skills | 7 | 1 | Install failure (H) |

Totals: ~193 failure-state rows audited, 31 with a real assertion, 20 features. No feature has a
component-level test of its error rendering; app-backend, observability, chat and preview are the
only features whose errors are asserted anywhere.

---

## Per-feature findings

### chat

| Failure state | Where the UI shows it | Covered by | Priority |
|---|---|---|---|
| New chat creation fails — `Couldn't open a new chat. Try again.` | `features/chat/src/react/index.tsx:102` (`role="alert"`); state `hooks.ts:305-310` | none | H |
| Stream lost / reconnecting — `Reconnecting…` | `features/chat/src/react/hooks.ts:447`, rendered `index.tsx:143` (`role="status"`) | none | H |
| Agent request rejected — `The agent request failed (<status>).` | `features/chat/src/react/hooks.ts:40` (thrown into Jini `ChatPane`) | none at UI level; `__tests__/terminal-notice.test.ts:13-18` covers only the generic projection | M |
| Turn failed notice + retry hint | `features/chat/src/terminal-notice.ts:4,24` (rendered by `@jini-ai/chat`) | `__tests__/terminal-notice.test.ts:13-18` | L |
| Interrupted turn offers Retry — `The last reply did not finish.` | `features/chat/src/react/index.tsx:118` | partial: `apps/shell/e2e/chat-retry-turn.test.mjs:64-87` asserts the button, not the text | M |
| Retry fails — `Couldn't retry. Check the selected runtime.` | `features/chat/src/react/index.tsx:118-122` | none | M |
| Selected engine unavailable — `<name> is not supported yet. <reason> Choose another runtime.` | `features/chat/src/react/index.tsx:137` (`role="alert"`); send disabled `:83-84` | `apps/shell/e2e/chat-retry-turn.test.mjs:75`; `dynamic-engine-picker.test.mjs:96-97` | L |
| Detected CLI unsupported in menu — `Detected, not supported yet. <reason>` | `features/chat/src/react/unsupported-agents.tsx:50` | `apps/shell/e2e/dynamic-engine-picker.test.mjs:52-55` | L |
| Missing CLI sign-in hint — `Sign in to <agent> to start a turn.` | `features/chat/src/react/index.tsx:275` (into Jini `ChatPane`) | none | M |
| Send blocked before settings/engine load — `Wait for AI agent settings to load.` / `Choose an available engine.` | `features/chat/src/react/hooks.ts:627`, `:494-497` | none | M |
| Tool-confirmation answer fails | `features/chat/src/react/hooks.ts:729` → `tool-confirmation.tsx:14` (`role="alert"`) | none | M |
| Attachments refused (size/type/count hint) | `features/chat/src/react/index.tsx:176-183` | `apps/shell/e2e/dock-parity.test.mjs:352-361` | L |
| Preview-repair preconditions refused | `features/chat/src/react/hooks.ts:83,86,89` → `features/preview/src/react/preview.tsx:53` | none | M |
| Chat preferences could not be saved | `features/chat/src/react/hooks.ts:142-159` (consumed by `@jini-ai/admin`) | none | L |
| Folder picker unavailable / folder not remembered | `features/chat/src/react/folders.ts:12,30` (into `@jini-ai/admin`) | none | L |

Notes: most turn/transport failures are handed to `@jini-ai/chat` rather than local JSX; the only
local chat error surfaces are the four in `index.tsx` plus `tool-confirmation.tsx`. Several
failures are swallowed: `followReply` retries non-HTTP errors forever (`hooks.ts:443-450`), Stop
failure only logs (`hooks.ts:117`), message-save failure only logs (`hooks.ts:355-356`).

### preview

| Failure state | Where the UI shows it | Covered by | Priority |
|---|---|---|---|
| Web/Expo build failure alert (compile error text, `Web build failed`) | `features/preview/src/react/preview.tsx:59` → `:168-170` (`role="alert"`) | `apps/shell/e2e/preview-build-recovery.test.mjs:56-57`; `preview-status.test.mjs:177-182`; `linked-demo.test.mjs:126-128` | L |
| Repair offer card — `Try a fix with Jenzi?` + `Fix it` / `Skip` | `features/preview/src/react/preview.tsx:61-66` | `apps/shell/e2e/preview-repair.test.mjs:66-67,85,120` | L |
| Repair request fails (message under offer) | `features/preview/src/react/preview.tsx:53`; state `hooks.ts:130` | none | M |
| Repair outcome notices — `Repair in progress…`, `Repair finished. … not verified.`, one-attempt message | `features/preview/src/react/preview.tsx:71-72,41` | none | M |
| Add/remove app face fails — `Could not change the app faces.` | `features/preview/src/react/preview.tsx:102` (`role="alert"`); `preview.hooks.ts:24-25` | none (`add-face.test.mjs` covers the API refusal only) | M |
| Pop-out blocked — `Allow pop-ups for Jenzi to open the preview.` | `features/preview/src/react/preview-window.hooks.ts:55` → `preview.tsx:59` | none | H |
| Preview data not saved in browser | `features/preview/src/react/preview.tsx:124-125`; state `hooks.ts:151-154` | none (`preview-storage.test.mjs` is happy-path only) | M |
| Phone preview start/bundle failure (Expo/Metro error text) | `features/preview/src/react/phone-preview.tsx:60`; message `phone-preview.hooks.ts:62-66` | partial: `repair-faces.test.mjs:58-77` reaches the stopped state; `phone-preview.mjs:16` fails on any alert without asserting | M |
| Phone preview stopped — `Phone preview stopped. Open a new QR code to reconnect.` | `features/preview/src/react/phone-preview.hooks.ts:5` → `phone-preview.tsx:60` | `apps/shell/e2e/phone-qr.test.mjs:158,222` | L |
| Expo SDK not approved yet — `Approve the Expo download first.` | `features/preview/src/react/phone-preview.tsx:36` | partial: `phone-qr.test.mjs:129` asserts disabled button only | M |
| Expo approval request/answer fails | `features/preview/src/react/expo-approval.tsx:9` (`role="alert"`); `hooks.ts:48,71` | none | M |
| Expo settings unreadable — `Could not read the saved app…` / `No readable Expo app.json yet…` | `features/preview/src/react/expo-page.tsx:105` (`role="status"`); `expo-readiness.hooks.ts:18,20` | none (`__tests__/expo-readiness.test.ts` covers only the parser) | M |
| Cloud build error (EAS/token/quota) | `features/preview/src/react/expo-page.tsx:133` (`role="alert"`); `hooks.ts:237-239` | `apps/shell/e2e/expo-cloud-build.test.mjs:36-38,48` (validation errors only) | L |
| Live-preview entry errors — `Invalid app ID.`, `App not found.`, list failure | `features/preview/src/react/hooks.ts:206,212-215` → `preview.tsx:195` | none | M |
| Stale phone QR notices | `features/preview/src/react/phone-preview.tsx:38,50` | partial: `repair-faces.test.mjs:58-77` asserts the Restart button, not the notices | L |

Notes: errors funnel through `PreviewError` (`preview.tsx:169`) and the repair `Notice`
(`preview.tsx:61`), so the build-failure path is well covered while everything around it is not.
Some failures never reach the UI because promises are swallowed: `shown()` (`preview.hooks.ts:85`),
`report()` (`preview.hooks.ts:105`), `repairState()` (`preview.hooks.ts:131`).

### design

| Failure state | Where the UI shows it | Covered by | Priority |
|---|---|---|---|
| Board list / poll refresh fails | `features/design/src/react/index.tsx:82`; set `hooks.ts:77` (fallback `hooks.ts:11`) | none | H |
| Board/screen/sketch action fails (create, save, duplicate, remove, mark, build) | `features/design/src/react/index.tsx:82`; set `hooks.ts:92` | none | H |
| Board layout save fails twice — `Board changes could not be saved. Reload the page and try again.` | `features/design/src/react/index.tsx:81` (`role="status"`, not alert); `hooks.ts:428,439` | none (`design-board-editable.test.mjs:164-165` asserts absence on a healthy run only) | H |
| Undo conflict — `Some of these screens were edited outside that AI turn. Nothing was undone.` | `features/design/src/react/index.tsx:82`; thrown `hooks.ts:183` | `apps/shell/e2e/design-undo.test.mjs:128` | L |
| Deep link to deleted board | `features/design/src/react/index.tsx:84`; flag `hooks.ts:30` | none | M |
| Reference image > 8 MB or upload fails | `features/design/src/react/index.tsx:82`; thrown `hooks.ts:163-164` | none | M |
| Screen capture fails | silent: `features/design/src/react/hooks.ts:230-231` | none | M |
| Screen measurement fails | silent: `features/design/src/react/hooks.ts:257` | none | L |
| Thumbnail/read save fails | silent: `features/design/src/react/hooks.ts:425-426` | none | L |
| No boards yet (empty state) | `features/design/src/react/index.tsx:85-88` | `apps/shell/e2e/design-board-memory.test.mjs:95` | L |
| No app selected | `features/design/src/react/index.tsx:43` | none | L |

### shipping

| Failure state | Where the UI shows it | Covered by | Priority |
|---|---|---|---|
| Cloudflare settings load fails — `Cloudflare Pages settings could not be loaded.` | `features/shipping/src/react/cloudflare.tsx:58`; set `:24` | none | H |
| Cloudflare save fails (raw server message / generic) | `features/shipping/src/react/cloudflare.tsx:58`; set `:39` | none (`cloudflare-pages.test.mjs:304-324` asserts the server 400 only) | H |
| Publish phase failures/unconfirmed/cancelled (`Deployment unconfirmed…`, `Uploaded, but the public app check failed.`, `Uploaded, not verified live.`, `Publication cancelled.`) | `features/shipping/src/react/cloudflare.tsx:59-60` (`role="status"`); copy `:10-12` | none (`cloudflare-pages.test.mjs:164` asserts the tool phase, not the rendered copy) | M |
| Publishing read-only until ownership verified | `features/shipping/src/react/cloudflare.tsx:46` | none | M |
| GitHub connections load fails — `Could not load the GitHub connections.` | `features/shipping/src/react/index.tsx:37`; set `hooks.ts:47` | none | H |
| GitHub repo verify/save fails (bad repo, permission denied, stale slot) | `features/shipping/src/react/index.tsx:57`; set `hooks.ts:64` | none (server 400s at `shipping.test.mjs:133,207-209`; no banner assertion) | H |
| Source ZIP download fails | `features/shipping/src/react/index.tsx:17`; set `hooks.ts:17` | none (happy path `shipping.test.mjs:63-125`) | M |
| Source push fails | no local UI: receipt renders only on success, `features/shipping/src/react/index.tsx:27` | none | M |
| GitHub token missing hint | `features/shipping/src/react/index.tsx:36` | `apps/shell/e2e/shipping.test.mjs:205` | L |
| Repository input empty (Verify disabled, no reason) | `features/shipping/src/react/index.tsx:54` | none | L |

### store-publishing

| Failure state | Where the UI shows it | Covered by | Priority |
|---|---|---|---|
| Initial status load fails; status line stays `Loading…`, alert `No action confirmed. Refresh status before trying again.` | `features/store-publishing/src/react/index.tsx:14-15`; set `hooks.ts:16-17` | none | H |
| Save/rotate key fails (same generic alert) | `features/store-publishing/src/react/index.tsx:15`; `hooks.ts:16-17` | none (happy path `apps/shell/e2e/store-plugins.test.mjs:95-97`) | H |
| Revoke key fails | `features/store-publishing/src/react/index.tsx:15,34` | none | M |
| Disable/select plugin version fails | `features/store-publishing/src/react/index.tsx:15,19,21` | none | M |
| Review/approval fails (card won't open, stale/denied approval); specific messages discarded | `features/store-publishing/src/react/index.tsx:15`; `hooks.ts:14-17`; composed at `apps/shell/src/composition/slices/store-publishing.tsx:11,15` | none (server stale/deny `store-plugins.test.mjs:153-162`) | M |
| Credentials missing — `Key required` | `features/store-publishing/src/react/index.tsx:23,32` | indirect only (`store-plugins.test.mjs:96` clicks Save key) | M |
| After any error, the primary next action is disabled with no explanation | `features/store-publishing/src/react/index.tsx:35` | none | L |
| Busy: all controls disabled, no status text | `features/store-publishing/src/react/index.tsx:16` (also 19,21,27,31,32,34,35) | none | L |
| Loading/disabled plugin version | `features/store-publishing/src/react/index.tsx:14` | none | L |

### secrets

| Failure state | Where the UI shows it | Covered by | Priority |
|---|---|---|---|
| Vault load fails — `Jenzi could not load the secrets.` | `features/secrets/src/react/index.tsx:72`; set `hooks.ts:37` | none | H |
| Save custom secret fails (raw server message) | `features/secrets/src/react/index.tsx:72`; set `hooks.ts:68` | none (`__tests__/credential-sets.test.ts:48-51` covers the server only) | H |
| Delete secret fails | `features/secrets/src/react/index.tsx:72`; set `hooks.ts:79` | none | M |
| Well-known token save fails — rendered inside the custom-secret form, not the token card | `features/secrets/src/react/index.tsx:72`; set `hooks.ts:96` | none (`__tests__/well-known.test.ts` is server-only) | M |
| Vault empty (table omitted, no empty-state copy) | `features/secrets/src/react/index.tsx:74` | none | L |
| 32-field cap: `Add value` disabled with no explanation | `features/secrets/src/react/index.tsx:66` | none | L |
| Site-key permission denied: panel omitted, no message | `features/secrets/src/react/hooks.ts:15` → `index.tsx:96` (`absent`) | none | L |
| Busy: every control disabled, no status text | `features/secrets/src/react/index.tsx:29,31,39,45,51,57,62,66-69,82-83` | none | L |

### apps

| Failure state | Where the UI shows it | Covered by | Priority |
|---|---|---|---|
| App list request fails | `features/apps/src/react/hooks.ts:26` → `index.tsx:85` (`role="alert"`); lobby `apps/shell/src/app/Shell.tsx:97` | none | H |
| Create app fails (invalid name, disk error) | `features/apps/src/react/hooks.ts:43` → `index.tsx:74` (`role="alert"`) | none (happy paths only: `app-source-layout.test.mjs:109`, `vue-starter.test.mjs:42`) | H |
| Move app to Trash fails | `features/apps/src/react/hooks.ts:62` → `index.tsx:85` | none (happy path `trash.test.mjs:87,142`) | M |
| Rename fails | `features/apps/src/react/hooks.ts:49-50` (no catch → shell error boundary; rename not wired to UI today) | none | L |
| Broken `jenzi.json` per app (`facesError`) | `features/apps/src/react/index.tsx:45,90`; source `server/index.ts:22-40` | `__tests__/faces.test.ts:26-37` (data only, not rendering) | M |
| Empty list — `No apps yet` rendered alongside the error banner | `features/apps/src/react/index.tsx:100-103` | none | L |
| Loading | `features/apps/src/react/index.tsx:86` (`role="status"`) | none | L |

### app-backend (best covered)

| Failure state | Where the UI shows it | Covered by | Priority |
|---|---|---|---|
| Owner status check fails → `App Admin is unavailable. Start the local data store first.` (+ incident id) | `features/app-backend/src/react/hooks.ts:66` → `index.tsx:54` (`Notice tone="danger"`) | `apps/shell/e2e/app-backend.test.mjs:565-567` | L |
| Wrong owner password | `features/app-backend/src/react/index.tsx:26,63-65` | `app-backend.test.mjs:172,176` (alert asserted, text not) | L |
| Setup conflict 409 `This app already has an owner.` | `features/app-backend/src/react/hooks.ts:86` → `index.tsx:60` | `app-backend.test.mjs:559` | L |
| Re-check after sign-in fails → `App Admin is unavailable. Try signing in again.` | `features/app-backend/src/react/hooks.ts:99` → `index.tsx:54` | none | M |
| Sign out fails → `App Admin could not finish the request.` | `features/app-backend/src/react/hooks.ts:94` → `index.tsx:73` | none | M |
| Members list fails → `Could not load members.` | `features/app-backend/src/react/hooks.ts:113` → `index.tsx:33` | none | M |
| Add member fails | `features/app-backend/src/react/hooks.ts:128` → `index.tsx:41` | none (happy path `app-backend.test.mjs:318-325`) | M |
| Backend status/enable/stop fails → `The local backend status could not be updated.` | `features/app-backend/src/react/index.tsx:110` (catches `:94,:105`) | none | M |
| Records list fails | `features/app-backend/src/react/records.tsx:46` (`Notice tone="danger"`) | none | M |
| Records unavailable | `features/app-backend/src/react/records.tsx:48` | none | L |
| Record save fails (validation) → `.save-error` | `features/app-backend/src/react/records.tsx:68-78`; styled `records.css:3` | `app-backend.test.mjs:274` (waits for `.save-error`, no message) | M |
| Version conflict → `This record changed. Reload before saving.` | `features/app-backend/src/react/records.tsx:70` | none | M |
| Publish/unpublish fails → `Could not ${op} the record.` | `features/app-backend/src/react/records.tsx:71` | none | M |
| Owner declines approval → `Change cancelled.` | `features/app-backend/src/react/records-hooks.ts:41` | `app-backend.test.mjs:292-297` (outcome only) | M |
| Record request fails → `Could not finish the record request.` | `features/app-backend/src/react/records-hooks.ts:47-48` | none | M |

### plugins

| Failure state | Where the UI shows it | Covered by | Priority |
|---|---|---|---|
| Plugin list fails | `features/plugins/src/react/hooks.ts:34` → `index.tsx:25` (`role="alert"`) | none | H |
| Install from folder fails (invalid manifest) | `features/plugins/src/react/hooks.ts:39` → `index.tsx:25` | `src/__tests__/hooks.test.ts:36-43` (controller state, no render) | M |
| Install fails on path escape/symlink/missing file | `features/plugins/src/react/hooks.ts:39` → `index.tsx:25` | `src/__tests__/folder.test.ts:30-37` (service only) | M |
| Enable/disable fails | `features/plugins/src/react/hooks.ts:39` → `index.tsx:25` | none | M |
| Remove fails (`Turn it off first`) | `features/plugins/src/react/hooks.ts:39` → `index.tsx:25` | `src/__tests__/hooks.test.ts:29-30` (controller only) | M |
| Post-action list refresh fails (error from a successful action is silently swapped) | `features/plugins/src/react/hooks.ts:40` → `index.tsx:25` | none | M |
| Plugin surface fails to open → `Could not open the plugin view.` | `features/plugins/src/react/hooks.ts:104` → `index.tsx:53` | none | M |
| Non-Error thrown → `Something went wrong.` | `features/plugins/src/react/hooks.ts:29` → `index.tsx:25` | none | L |
| Empty list `No plugins installed yet.` | `features/plugins/src/react/index.tsx:32` | `apps/shell/e2e/agent-plugins.test.mjs:186` (text present) | L |
| Remove disabled for enabled plugin, no reason shown | `features/plugins/src/react/index.tsx:40` | none | M |
| Disabled plugin hint `Enable this plugin to open its view.` | `features/plugins/src/react/index.tsx:52` | none | L |
| Loading | `features/plugins/src/react/index.tsx:31` (`role="status"`) | none | L |

### agent-plugins

| Failure state | Where the UI shows it | Covered by | Priority |
|---|---|---|---|
| Initial list fails (error and empty state render together) | `features/agent-plugins/src/react/hooks.ts:17` → `index.tsx:35`; empty `:47` | none | H |
| Toggle fails — `This plugin is also a regular plugin. Switch it on the Plugins page.` | `features/agent-plugins/src/react/hooks.ts:6-8,22` → `index.tsx:35` | `__tests__/hooks.test.ts:35-45` (controller only) | M |
| Install from folder fails (`plugin.json is missing $schema`) | `features/agent-plugins/src/react/hooks.ts:22` → `index.tsx:35` | `__tests__/hooks.test.ts:47-58` (controller only) | M |
| Uninstall fails | `features/agent-plugins/src/react/hooks.ts:22` → `index.tsx:35` | none | M |
| ZIP install fails (unsafe archive, server refusal) | `features/agent-plugins/src/react/hooks.ts:22` → `index.tsx:35` | none at UI (`apps/shell/e2e/agent-plugins.test.mjs:305-312` is API only) | M |
| ZIP too large, client-side → 512,000-byte message | `features/agent-plugins/src/react/hooks.ts:84-86` → `index.tsx:35` | none at UI (`agent-plugins.test.mjs:269-273` tests the server cap) | M |
| Reading picked ZIP fails | `features/agent-plugins/src/react/hooks.ts:89` → `index.tsx:35` | none | L |
| Non-Error thrown → `Agent plugins could not complete that.` | `features/agent-plugins/src/react/hooks.ts:8` → `index.tsx:35` | none | L |
| Empty list `No plugins installed yet.` | `features/agent-plugins/src/react/index.tsx:47` | none | L |
| Package files empty → `No package files.` | `features/agent-plugins/src/react/index.tsx:61` (`role="status"`) | none | L |
| Loading | `features/agent-plugins/src/react/index.tsx:47` (`role="status"`) | none | L |

### ai-providers

| Failure state | Where the UI shows it | Covered by | Priority |
|---|---|---|---|
| API-key save failed (invalid key / server error) in `.save-error` | `features/ai-providers/src/react/SettingsExecution.tsx:55`; `saveState` from `credential` | none | H |
| Live model discovery failed — `Could not load live models…` | `features/ai-providers/src/react/settings-credential.hooks.ts:33` → Jini `ByokProviderForm` (`role=status`) | none | H |
| Execution settings load failed — `Could not load execution settings.` | `features/ai-providers/src/react/hooks.ts:22`; `Notice` at `apps/shell/src/composition/slices/settings.tsx:125`; send then throws `Wait for AI agent settings to load.` (`features/chat/src/react/hooks.ts:627`) | none | H |
| Test connection failed (probe message) | `features/ai-providers/src/react/settings-credential.hooks.ts:16,36` → `ByokProviderForm` (`role=alert`) | none (success only: `apps/shell/e2e/ai-providers.test.mjs:424-425`) | M |
| Execution settings save failed | `apps/shell/src/composition/slices/settings.tsx:126`; `features/ai-providers/src/react/hooks.ts:64` | none | M |
| Disconnect failed | `features/ai-providers/src/react/SettingsExecution.tsx:56`; set `settings-credential.hooks.ts:88` | none | M |
| Local CLI scan failed — `Could not scan local CLIs.` | `features/ai-providers/src/react/hooks.ts:108,174,186` → Jini `LocalCliAgentList` (`role=alert`) | none | M |
| Stored key belongs to another provider | `features/ai-providers/src/react/SettingsExecution.tsx:34-37` | none | M |
| No usable CLI installed — `Unavailable on this machine · X, Y` | `features/ai-providers/src/react/SettingsExecution.tsx:25` | none (`ai-providers.test.mjs:65` mocks `available:false`, never asserts the copy) | L |
| Unsupported CLI detected | `features/ai-providers/src/react/SettingsExecution.tsx:41` | `apps/shell/e2e/ai-providers.test.mjs:72` | L |
| No model picked — `Pick a model` | `features/ai-providers/src/react/SettingsExecution.tsx:46` | `ai-providers.test.mjs:133,142` | L |
| Save key disabled with no key (hint only) | `features/ai-providers/src/react/SettingsExecution.tsx:36,49` | `ai-providers.test.mjs:408` (disabled only) | L |

Note: credential GET failure is deliberately silent in Jini's `useExecutionCredential` (no local UI).

### appearance

| Failure state | Where the UI shows it | Covered by | Priority |
|---|---|---|---|
| Theme/font/accent save failed | `features/appearance/src/react/index.tsx:85`; `hooks.ts:174`; resync `runtime.ts:176-179` | `apps/shell/e2e/appearance-saves.test.mjs:75` (theme only, not accent) | M |
| Import/remove rejected by the server | `features/appearance/src/react/hooks.ts:196,242` → `index.tsx:213` | none (client-side validation only) | M |
| Package missing theme.css / bad manifest JSON / over cap | `features/appearance/src/react/hooks.ts:144,145,146,152` → `index.tsx:180` | none (missing manifest and font total covered) | M |
| Export design system failed (picker/write permission) | `features/appearance/src/react/hooks.ts:279` → `index.tsx:180` | none | M |
| Theme.css import rejected (validator message) | `features/appearance/src/react/index.tsx:213`; `hooks.ts:203-205` | `apps/shell/e2e/appearance.test.mjs:172` | L |
| Theme.css not UTF-8 | `features/appearance/src/react/hooks.ts:221` → `index.tsx:213` | `appearance.test.mjs:283` | L |
| Theme.css too large | `features/appearance/src/react/hooks.ts:214` → `index.tsx:213` | none | L |
| Package missing manifest | `features/appearance/src/react/hooks.ts:142` → `index.tsx:180` | `appearance-2.test.mjs:500` | L |
| Package fonts over budget | `features/appearance/src/react/hooks.ts:162` → `index.tsx:180` | `appearance-2.test.mjs:614` | L |
| Download template failed | `features/appearance/src/react/hooks.ts:287` → `index.tsx:180` | none | L |
| Theme fonts failed to load (silently skipped) | `features/appearance/src/react/runtime.ts:108-110` (no UI) | none | L |
| Boot load failed (cached look kept, no notice) | `features/appearance/src/react/runtime.ts:211` | none | L |

### settings

| Failure state | Where the UI shows it | Covered by | Priority |
|---|---|---|---|
| Language choice not persisted (localStorage write fails) | silent: `features/settings/src/react/hooks.ts:9,15` | none | L |
| Interface toggles not persisted | silent: `features/settings/src/react/hooks.ts:9,29-30` | none | L |
| Unknown locale code ignored | `features/settings/src/react/hooks.ts:20` (no feedback) | none | L |
| Missing translation (English key rendered as-is) | `features/settings/src/react/i18n.ts:41-42` | none (`apps/shell/e2e/settings-language.test.mjs:29` only checks existing strings) | L |
| Interface-panel errors | delegated to `@jini-ai/admin` at `features/settings/src/react/index.tsx:37` | none | L |

### sidebar-links

| Failure state | Where the UI shows it | Covered by | Priority |
|---|---|---|---|
| Cross-tab save conflict → Jini `Could not save sidebar preferences.` | `features/sidebar-links/src/react/hooks.ts:44`; rendered by `@jini-ai/admin` | none (cross-tab happy path `apps/shell/e2e/sidebar-reorder.test.mjs:209`) | M |
| Preferences load failed → Jini `Could not load sidebar preferences. Default links are shown.` | `features/sidebar-links/src/react/hooks.ts:29` | none | M |
| Save failed (quota/security) | `features/sidebar-links/src/react/hooks.ts:46` | none | L |
| Corrupt saved JSON (silently resets to defaults) | `features/sidebar-links/src/react/hooks.ts:16,33-40` | none | L |
| Cross-window storage event rebinds the port | `features/sidebar-links/src/react/hooks.ts:58-67` | `sidebar-reorder.test.mjs:209` | L |

### observability

| Failure state | Where the UI shows it | Covered by | Priority |
|---|---|---|---|
| Memory poll failed / unavailable — chip `Memory —`, `Memory unavailable` | `features/observability/src/react/memory-chip.tsx:99,120` | `apps/shell/e2e/memory-chip.test.mjs:342-346` | L |
| Dialog total unavailable — `Total memory: Unavailable` | `features/observability/src/react/memory-chip.tsx:76` | partial (dialog opened, line never asserted) | L |
| Stop preview failed — `Jenzi could not stop that preview. Try again.` | `features/observability/src/react/memory-chip.tsx:77` (`role="alert"`); set `:108` | none | M |
| Stop in progress — `Stopping…`, Stop buttons disabled | `features/observability/src/react/memory-chip.tsx:51` | none | L |
| Overview/status fetch failed | `features/observability/src/react/hooks.ts:67`; `index.tsx:30` | none (happy path `observability.test.mjs:232`) | M |
| Recent errors fetch failed | `features/observability/src/react/hooks.ts:74`; `index.tsx:30` | none (happy path `observability.test.mjs:282`) | M |
| Durable capture unavailable — `Export is off. Durable capture is unavailable.` | `features/observability/src/react/hooks.ts:69-71` | none | L |
| Tool-gaps fetch failed | `features/observability/src/react/hooks.ts:83` | none | L |

### integrations

| Failure state | Where the UI shows it | Covered by | Priority |
|---|---|---|---|
| MCP server unreachable — `Could not reach the server.` | `features/integrations/src/react/hooks.ts:68` (credential text) | none | M |
| Server roster failed to load | `features/integrations/src/react/hooks.ts:24,64` → Jini `ExternalMcpPanelSections` (`role=alert`) | none | M |
| Admissions/permissions failed to load | `features/integrations/src/react/hooks.ts:77-89` | none | M |
| Save server failed | `features/integrations/src/react/hooks.ts:24,71` → Jini form status | API-level only (`apps/shell/e2e/integrations.test.mjs:104-114`) | M |
| Remove server failed | `features/integrations/src/react/hooks.ts:24,71` | none | M |
| Restart assistant permission denied | `features/integrations/src/react/hooks.ts:82` → Jini `AdmissionRestartFooter` | none | M |
| Probe/test connection failed | `features/integrations/src/react/hooks.ts:68,91` | API-level only (`integrations.test.mjs:119`, 502) | M |
| Version conflict on save | `features/integrations/src/react/hooks.ts:4,71` | none | M |
| Shared-connection render throw | `features/integrations/src/react/index.tsx:38` → page error boundary | none (currently unreachable: auth mode forced to `none`) | L |
| Empty state `No MCP servers configured.` | Jini panel | `integrations.test.mjs:216` | L |

### terminal

| Failure state | Where the UI shows it | Covered by | Priority |
|---|---|---|---|
| Open failed (PTY/spawn, missing native module/CLI, app root 404); raw server message | `features/terminal/src/react/hooks.ts:85` (`setError`) → `panel.tsx:21` (`role="alert"`) | none | H |
| Shell exited / shell restart: `Shell exited.` only when output is empty; otherwise silent with input disabled and prompt hidden | `features/terminal/src/react/hooks.ts:80-82` → `panel.tsx:22` (render), `:23-26` (hidden prompt / disabled input) | none (restart e2e only checks process reaping `workbench-terminal.test.mjs:113-114`; API closure `:85-89`) | H |
| Open failed (network/HTTP) — `Failed to fetch` or `The terminal request failed.` (`apps/shell/src/composition/slices/terminal.tsx:12`) | `features/terminal/src/react/hooks.ts:85` → `panel.tsx:21` | none | M |
| Open failed (permission denied 403) | `features/terminal/src/react/hooks.ts:85` → `panel.tsx:21` | none at UI (API 403 only `workbench-terminal.test.mjs:71-74`) | M |
| Close failed (`The terminal did not close.`) | `features/terminal/src/react/hooks.ts:19` → `:109` → `panel.tsx:21` | none | M |
| Write failed (`The terminal session has ended.`; typed command cleared anyway) | `features/terminal/src/react/hooks.ts:125-127,154-157` → `panel.tsx:21` | none | M |
| Output stream drops (EventSource error) — no error handler | no local UI: `features/terminal/src/react/hooks.ts:9-12`; port listens only `data`/`exit` at `apps/shell/src/composition/slices/terminal.tsx:20-29` | none | M |
| Cleanup close failure swallowed | `features/terminal/src/react/hooks.ts:39,64-66` | none | L |

### trash

| Failure state | Where the UI shows it | Covered by | Priority |
|---|---|---|---|
| List/load failed — `Jenzi could not load Trash.` (server reason dropped) | `features/trash/src/react/hooks.ts:15`; screen from `@jini-ai/admin` | none | H |
| Restore failed (raw API message) | `features/trash/src/react/hooks.ts:16` | none (happy restore `apps/shell/e2e/trash.test.mjs:65-69`) | M |
| Permanent delete failed (raw API message) | `features/trash/src/react/hooks.ts:16` | none (happy purge `trash.test.mjs:124-128`) | M |
| Partial restore outcomes `version-changed` / `not-found` | `features/trash/src/server/index.ts:126` → row UI via `hooks.ts:16` | none (race restore only asserts `restored === 1` `trash.test.mjs:185-186`) | M |
| Corrupt trash metadata / listing error | `features/trash/src/server/index.ts:76,94-96` → load error `hooks.ts:15` | none | M |
| Empty state `The Trash is empty.` | package screen | `apps/shell/e2e/desktop-walk.ci.mjs:107` | L |

### voice-input

| Failure state | Where the UI shows it | Covered by | Priority |
|---|---|---|---|
| No desktop speech bridge (`NO_DESKTOP_SHELL_REASON`, browser window) | `features/voice-input/src/react/voice-jini078.ts:19` (`isAvailable`) → `@jini-ai/voice` `PushToTalkMicButton` | none (e2e always has a bridge: `apps/shell/e2e/voice-input.test.mjs:71-78`) | M |
| Capture created without bridge — `Speech input is not available in this window.` | `features/voice-input/src/react/voice-jini078.ts:20` (throws; handled in package or reaches shell boundary) | none | M |
| Mic permission denied | package UI; source bound at `features/voice-input/src/react/voice-jini078.ts:22-24` | partial: behavior only (`voice-input.test.mjs:149-153`), no message asserted | M |
| Transcription failed | package UI | none (fixture transcriber always succeeds `voice-input.test.mjs:30-39`) | M |
| Late permission grant after release | package UI | `voice-input.test.mjs:155-163` | L |

### skills

| Failure state | Where the UI shows it | Covered by | Priority |
|---|---|---|---|
| Skills list/API failure (raw message or fallback) | `features/skills/src/react/hooks.ts:34-35` → `SkillsScreen` (`@jini-ai/admin`) | none | H |
| Install failed (network, GitHub fetch, validation) | `features/skills/src/react/hooks.ts:39-40,47` → package notice | none at UI (API 400s only `apps/shell/e2e/skills.test.mjs:64-74`) | H |
| Non-GitHub URL — `Skills can only be downloaded from public GitHub repositories.` | `features/skills/src/site-host.ts:42` → install failure UI | none | M |
| Guidance load failed — `Could not load this skill. Try again.` | `features/skills/src/react/hooks.ts:31` → package UI | none | M |
| Skill files inspect failed | `features/skills/src/react/hooks.ts:60` → files modal | none (happy inspect `skills.test.mjs:155-186`) | M |
| Remove/toggle failed | `features/skills/src/react/hooks.ts:56` → package UI | none (approve/deny happy paths `skills.test.mjs:247-266`) | M |
| Empty state `No skills installed yet` | package screen | `skills.test.mjs:140` | L |

---

## Cross-cutting findings

### H1. No feature has a component-level test of its error rendering
`features/*/__tests__` contain only server/pure-logic tests (preview parsers, plugin services,
credential sets, chat projections, etc.). Every error banner in this audit is JSX in a `.tsx`
entry point (e.g. `features/plugins/src/react/index.tsx:25`,
`features/agent-plugins/src/react/index.tsx:35`, `features/secrets/src/react/index.tsx:72`,
`features/store-publishing/src/react/index.tsx:15`) and none is rendered in a test. The e2e suite
asserts rendered errors for only four features (chat, preview, appearance, app-backend) plus
scattered shell-wide cases.

### H2. Error and empty state render together
`features/apps/src/react/index.tsx:85` + `:100` and `features/agent-plugins/src/react/index.tsx:35`
+ `:47` show the alert and the "none yet" copy in the same render, so a failed load looks like an
empty list. Stale errors also survive successful refreshes: the error string is never cleared on
success (`features/apps/src/react/hooks.ts:25`, `features/plugins/src/react/hooks.ts:33`,
`features/agent-plugins/src/react/hooks.ts:17`), and in the lobby `apps.error` takes precedence
over the list (`apps/shell/src/app/Shell.tsx:97`).

### H3. Failure causes are flattened into one generic string
- `features/store-publishing/src/react/hooks.ts:16-17` collapses every failure to a boolean; the
  specific messages composed in `apps/shell/src/composition/slices/store-publishing.tsx:11,15`
  are discarded and the user always sees `No action confirmed. Refresh status before trying again.`
- `features/design/src/react/hooks.ts:11` falls back to `The Design action failed.` for every
  action; `features/shipping/src/react/hooks.ts:34` and `features/secrets/src/react/hooks.ts:68,
  79,96` print raw server text.
- Missing CLI, permission denied, approval denied and shell restart therefore look identical.

### H4. Errors are rendered in the wrong place
`features/secrets/src/react/index.tsx:72`: vault load, delete and well-known-token failures all
render inside the custom-secret form rather than next to the failed card/table.

### H5. Silent failures (no UI at all)
- chat: `followReply` retries non-HTTP errors forever (`features/chat/src/react/hooks.ts:443-450`),
  Stop failure logs only (`:117`), message-save failure logs only (`:355-356`).
- preview: `shown()` (`features/preview/src/react/preview.hooks.ts:85`), `report()` (`:105`),
  `repairState()` (`:131`).
- terminal: stream error has no handler (`features/terminal/src/react/hooks.ts:9-12`); cleanup
  close is swallowed (`:39`).
- design: capture/measure/thumbnail failures (`features/design/src/react/hooks.ts:230-231,257,
  425-426`).
- settings/appearance: localStorage and font/boot failures
  (`features/settings/src/react/hooks.ts:9`, `features/appearance/src/react/runtime.ts:108-110,
  211`).
- trash: load error drops the server reason (`features/trash/src/react/hooks.ts:15`).

### H6. Shell restart is only tested as a success path
`apps/shell/e2e/shipping.test.mjs:168-172` and `app-backend.test.mjs:275` restart and assert
persistence. No test asserts what a user sees when a restart kills an in-flight terminal
(`features/terminal/src/react/hooks.ts:80-82`) or leaves a chat turn unfinished
(`features/chat/src/react/index.tsx:118`).

### H7. Error paths exist but are unreachable in tests
`features/integrations/src/react/index.tsx:19,38` would hit the shell `KitErrorBoundary`
(`apps/shell/src/app/Shell.tsx:109-113`) if a future auth mode enabled them; currently auth is
forced to `none` (`features/integrations/src/react/hooks.ts:26`).

---

## Fix plan (small, independent units)

Unit test infrastructure does not exist for feature components in this repo, so each unit is an
e2e addition in the existing style unless noted. Repo rules: no local test runs (CI runs them),
use existing fixtures/mocks, do not weaken existing tests. Each unit is independent and can land
alone.

1. **terminal-open-failure** (H): in `apps/shell/e2e/workbench-terminal.test.mjs`, force the
   terminal open port to reject (mock the slice's `open` to throw / return 500) and assert
   `panel.tsx:21`'s `role="alert"` text. Acceptance: alert visible, terminal not opened.
2. **terminal-shell-exit** (H): same file, exit the PTY after some output and assert the input is
   disabled; then fix `panel.tsx:22` so `Shell exited.` (or equivalent) is always shown, not only
   when the scrollback is empty, and assert it. Acceptance: message visible with non-empty output.
3. **preview-popup-blocked** (H): in `apps/shell/e2e/` (a preview test), stub `window.open` to
   return `null` and assert `Allow pop-ups for Jenzi to open the preview.` (`preview.tsx:59`).
4. **chat-reconnect** (H): in `apps/shell/e2e/chat-page.test.mjs` (or a new file), drop the reply
   stream mid-turn and assert the `Reconnecting…` status (`index.tsx:143`); also add a bound on
   the retry loop so a permanently failing stream ends in a visible failure instead of retrying
   forever (`hooks.ts:443-450`).
5. **design-save-failure** (H): in `apps/shell/e2e/design-board-editable.test.mjs`, make
   `design.board.layout` fail and assert the `Board changes could not be saved.` notice
   (`index.tsx:81`); consider promoting it to `role="alert"`.
6. **shipping-load-failures** (H): in `apps/shell/e2e/shipping.test.mjs`, fail the GitHub
   connections load and the Cloudflare settings load, asserting the two banners
   (`shipping/src/react/index.tsx:37`, `cloudflare.tsx:58`); repeat with a failing save.
7. **secrets-load-save** (H): in `apps/shell/e2e/secrets.test.mjs`, fail the vault load and a
   secret save, asserting the alert (`secrets/src/react/index.tsx:72`) and that it renders next
   to the failing section, not inside the custom form.
8. **store-status-load** (H): in `apps/shell/e2e/store-plugins.test.mjs`, fail the initial
   `status` call and assert the alert (`store-publishing/src/react/index.tsx:15`) and that the
   status line no longer stays `Loading…`.
9. **plugins-list-failure** (H): in `apps/shell/e2e/agent-plugins.test.mjs` (covers both plugin
   pages), fail the list request and assert the alert; assert the empty-state copy is not shown at
   the same time (`plugins/index.tsx:25,32`, `agent-plugins/index.tsx:35,47`).
10. **apps-list-create** (H): in `apps/shell/e2e/` (lobby test), fail `apps.list` and a create
    call, asserting the alerts (`apps/src/react/index.tsx:74,85`) and the empty-state/error
    combination.
11. **byok-save-discover** (H): in `apps/shell/e2e/ai-providers.test.mjs`, reject the key save
    and live model discovery, asserting `.save-error` (`SettingsExecution.tsx:55`) and the
    discovery status (`settings-credential.hooks.ts:33`).
12. **skills-install-failure** (H): in `apps/shell/e2e/skills.test.mjs`, fail the install
    (GitHub fetch error) and assert the package notice produced from
    `skills/src/react/hooks.ts:39-40`.
13. **trash-load-failure** (H): in `apps/shell/e2e/trash.test.mjs`, fail the trash list and assert
    `Jenzi could not load Trash.`; also include the server's reason instead of discarding it
    (`trash/src/react/hooks.ts:15`).
14. **chat-retry-failure** (M): in `apps/shell/e2e/chat-retry-turn.test.mjs`, make the retry fail
    and assert `Couldn't retry. Check the selected runtime.` (`index.tsx:118`).
15. **preview-repair-send-failure** (M): in `apps/shell/e2e/preview-repair.test.mjs`, reject the
    repair request and assert the message under the offer (`preview.tsx:53`).
16. **preview-face-change-failure** (M): in `apps/shell/e2e/add-face.test.mjs`, make the face
    change fail and assert `Could not change the app faces.` (`preview.tsx:102`).
17. **observability-stop-failure** (M): in `apps/shell/e2e/memory-chip.test.mjs`, make
    `stopPreview` reject and assert `Jenzi could not stop that preview. Try again.`
    (`memory-chip.tsx:77`).
18. **integrations-probe-failure** (M): in `apps/shell/e2e/integrations.test.mjs`, fail a probe and
    a save, asserting `Could not reach the server.` and the form error
    (`integrations/src/react/hooks.ts:68,71`).
19. **voice-transcription-failure** (M): in `apps/shell/e2e/voice-input.test.mjs`, make the
    fixture transcriber reject and assert the user-visible message from the package.
20. **app-backend-members-records** (M): in `apps/shell/e2e/app-backend.test.mjs`, fail the
    members list and the records list, asserting `Could not load members.` (`index.tsx:33`) and
    the records `Notice` (`records.tsx:46`).

Ordering: 1–13 are the H items; 14–20 are M items. Each unit touches one e2e file (plus at most
one source file when the unit also fixes a swallowed/silent error) and asserts one failure state.

---

## Verification notes

- All `features/*/src` React entry points, hooks and components were read; line numbers in the
  per-feature tables were checked against the files during the audit, and every H-priority row
  was re-read and line-checked during synthesis.
- E2E coverage was determined by grepping `apps/shell/e2e/*.test.mjs` for failure vocabulary near
  DOM assertions and reading the surrounding lines; no whole-suite run was performed (repo rule:
  tests run in CI only).
- Not verified: whether `@jini-ai/*` package components render their own error copy for the
  delegated screens (trash, skills, voice, secrets panel, store-publishing cards) beyond the
  messages the local hooks pass in; those packages are outside this repo.
