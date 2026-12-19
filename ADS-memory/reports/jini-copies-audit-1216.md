# Jenzi code that copies Jini (audit 2026-12-16)

Requested by jini-7a after Jini #147 ("How Jini works": wire through ports, never keep parallel copies). This was a read-only audit by CodeBase Analyzer, using rg and file reads. Installed Jini versions: http-kit, cms and diagnostics 0.7.20; vibecoding and theming 0.7.12.

## Copies, to move onto Jini
1. **Appearance**, ~730 lines.
   - Jenzi files: features/appearance/src/server/appearance.ts, src/shared/theme-package.ts and src/react/runtime.ts.
   - Jini equivalent: @jini-ai/theming/server createAppearance, the theming root checkThemePackage/toBase64/isWoff2, theming/react, and the admin shell appearance draft store.
   - Confidence: HIGH.
2. **Turn undo**, ~320 lines.
   - Jenzi files: apps/shell/server/turn-changes.ts and src/shared/reverse-changes.ts.
   - Jini equivalent: @jini-ai/vibecoding/core createTurnChangeReceipt and undoTurnChangeReceipt.
   - Confidence: HIGH.
   - Needs Jini to add two things first: confirm-then-undo for unverified changes, and native tool_use receipt capture with a bounded O_NOFOLLOW read.
3. **Design board commands**, ~685 lines.
   - Jenzi files: features/design/src/server/tools.ts and store.ts.
   - Jini equivalent: @jini-ai/canvas createDesignCanvas plus the CanvasStore port and canvas/sql.
   - Confidence: MED-HIGH.
   - Needs Jini to add the screen and sketch command kinds first.
4. **Trash**, ~250 lines.
   - Jenzi files: features/trash/src/server/index.ts and record.ts.
   - Jini equivalent: @jini-ai/cms/trash, plus adapters/directory.
   - Confidence: HIGH.
5. **Local access policy**, 145 lines.
   - Jenzi file: apps/shell/server/local-access.ts. Its own comment says to replace it once http-kit ships this.
   - Jini equivalent: @jini-ai/http-kit/local-access, which is in the installed 0.7.20.
   - Confidence: HIGH.
6. **Agent-plugins page controller**, 92 lines.
   - Jenzi file: features/agent-plugins/src/react/hooks.ts.
   - Jini equivalent: @jini-ai/admin/agent-plugins createAgentPluginsController.
   - Confidence: MED.
7. **Port picking**, 90 lines.
   - Jenzi file: apps/shell/server/port-plan.ts.
   - Jini equivalent: @jini-ai/devops/local-dev createPreviewPortPicker.
   - Confidence: MED-HIGH.
8. **Plugin zip reader**, ~100 lines.
   - Jenzi file: features/agent-plugins/src/zip.ts.
   - Jini equivalent: @jini-ai/agent-plugins/lifecycle/yauzl, or plugins/host/node/archive-reader.
   - Confidence: MED.
9. **Chat DB migrations**, 73 lines.
   - Jenzi file: features/chat/src/server/chat-history-migrations.ts.
   - Jini equivalent: @jini-ai/db/migrate runMigrations, which app-backend already uses.
   - Confidence: MED.
10. **Store-publishing approval claim**, 43 lines.
    - Jenzi file: features/store-publishing/src/server/approval.ts.
    - Jini equivalent: @jini-ai/core/gated-mutations.
    - Confidence: LOW-MED.

## Ask Jini to extend
- **observability log-buffer.ts and log-file.ts:** a redact-on-write ring buffer and rotating file sink. Ask for a reference ServerLogSourcePort in @jini-ai/diagnostics.
- **chat agent-sessions.ts:** keys sessions by agent, model, reasoning and toolScope. The daemon AgentSessionStore keys only by conversation and agent.
- **apps/shell/server/chat-runs.ts:** a detached run registry with backlog replay and effect buffering. daemon createRunLifecycle and createLiveRunTracker cover part of this. Low confidence that it's a copy.

## Suggested order
1. Items 5 and 4: drop-ins.
2. Item 1.
3. Item 2, after the receipts extension.
4. Item 3, after the canvas screen and sketch commands.

## Update 12-16 (jini-7a)
(e) chat-runs.ts goes into the Jini daemon, queued after (d) with a short design first. The daemon already has detached runs and cursor replay. Still missing there:
- frames stored through a Store port;
- the per-window effect channel that's never persisted;
- dropping stale approval cards;
- the synthesized text event;
- a receipt from stop().

Keep chat-runs.ts until that ships. Then it shrinks to wiring a Store port and an origin-window id.
