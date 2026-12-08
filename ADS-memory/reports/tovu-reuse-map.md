# Tovu reuse map (from tovu-04, 2026-12-07)

Every Codex brief must cite this map.
- W = /Users/la/Programming/Tovu/apps/website/src
- A = /Users/la/Programming/Tovu/apps/admin/src
- Tovu is read-only.

## (a) Skills
- **Tovu paths:** A/features/skills/{SkillsPage.tsx,api.ts,skills-host.hooks.ts}; A/components/AssistantDock/hooks/composer-discovery.hooks.ts; W/features/skills/site-host.ts; W/server/runtime/composition/modules/skills.ts.
- **How:** skills are folders on disk (TOVU_SKILLS_DIR, default <site>/skills), with no database. Chat sees them through a composer capability source and promptWithSelectedSkills. Enabled skills are also registered as tools.
- **Jini:**
  - @jini-ai/admin/screens/skills/* and /screens/plugins/{composer-skills.hooks,selected-skills};
  - @jini-ai/agentic/react/skills/* and /skills/{install,tools,site/*};
  - @jini-ai/agent-plugins/react/installed-skills-composer-source;
  - @jini-ai/cms/admin-http/routes/skills/*.

## (b) External MCP
- **Tovu paths:** A/features/providers/Providers.tsx (External MCP tab); A/features/settings/ExternalMcpSettingsPanel.tsx; A/integrations/jini-admin/settings-external-mcp-oauth-connect.hooks.ts; W/features/external-mcp/*; W/server/runtime/composition/modules/external-mcp.ts; W/server/inbound/public-http/routes/oauth/callback-page.ts; W/assistant/{external-mcp-federation-runtime.ts,mcp-federation/*}.
- **How:** secrets are sealed in the vault. OAuth runs through a hosted service and a public callback page. Federation turns each enabled server into ToolRegistrations, behind a call-confirmation gate.
- **Jini:** @jini-ai/mcp/{federation,federation/hosted,federation/stdio,external/*,react/external-mcp/*}; @jini-ai/integrations/api-connections/hosted-mcp; @jini-ai/oauth; @jini-ai/cms/admin-http/routes/external-mcp/*.

## (c) Observability and errors
- **Tovu paths:** W/server/runtime/composition/{provider-plugins.ts,error-reporter.ts,observability-export.ts}; A/main.tsx; A/lib/{browser-telemetry.ts,admin-failure-channel.ts}; W/platform/server-logs/log-file.ts.
- **How:**
  - Sentry and OpenTelemetry are Jini provider plugins, loaded only when enabled.
  - Ports are combined with combineObservabilityPorts.
  - Incidents go through one redacting createErrorReporter.
  - Browser errors are POSTed to /telemetry.
  - createFailureChannel shows a page-wide failure notice.
- **Jini:** @jini-ai/provider-plugins/{observability-sentry,observability-opentelemetry}; @jini-ai/diagnostics/{observability,observability/node,server-logs/*}; @jini-ai/core/{contracts/observability,errors/reporter}; @jini-ai/plugins/host.

## (d) Source control and export
- **Tovu paths:** A/features/source-control/source-control-panel.tsx; A/features/import-export/*; W/features/source-control/{commit-site.ts,tool-registrations.ts}; W/features/site-backup/*; W/features/site-export.
- **Jini:** @jini-ai/devops/{source-control,source-control/site/*,source-control/react,backup/site/*,static-export}; @jini-ai/admin/{screens/import-export,source-control/*}.

## (e) Deployment
- **Tovu paths:** A/features/deployment/{deployment-panel.tsx,StaticSiteTab.tsx,hooks/use-static-publish.hooks.ts}; W/features/deployments/{static-publish/*,deploy-targets/registry.ts,deploy-config.ts}.
- **How:** deploy targets come in as agent-plugin contributions.
- **Jini:** @jini-ai/devops/{deploy,deploy/react,deploy/site/*}; @jini-ai/admin/deployment/*.

## (f) Auth, database and storage
- **Auth:** W/features/{identity,member-login}; W/server/inbound/admin-http/owner-{passkey,mfa,recovery}-routes.ts. Jini: @jini-ai/user-management (/server/sql, /identity/sql/*, /member-login/*, /react).
- **Database:** W/server/runtime/composition/open-site-store.ts and W/platform/db/*. SQLite is the default; pglite or postgres is chosen per site. Jini: @jini-ai/db (/kernel, /secrets-vault, /data-modules).
- **Storage:** W/features/{object-storage,storage}. Jini: @jini-ai/cms/media and @jini-ai/platform/object-store.

## (g) AI providers and models
- **Tovu paths:** A/features/settings/SettingsUi.tsx (Execution tab); A/lib/execution-settings.ts; W/assistant/{agents.ts,byok-credential.ts,execution-mode-settings.ts}.
- **How:** settings are stored under core.execution. The BYOK key is sealed. CLIs come from AGENT_DEFS.
- **Jini:** @jini-ai/agent-runtime (/providers/credentials, /model-discovery); @jini-ai/ui ExecutionTab; @jini-ai/admin/screens/assistant-settings/*.

## (h) Voice
- **Tovu paths:** A/features/voice-input/*; apps/desktop/src/speech/{preload-speech.cts,speech-host-config.ts}.
- **How:** window.tovuVoice is the capability gate, using @jini-ai/desktop-host IPC and on-device transcription.
- **UPDATE (tovu-04):** use the published **@jini-ai/voice@0.7.8**. Jenzi does not need Tovu's branch.
  - The root has the SpeechBridge contract and the space-hold rules.
  - /desktop has host IPC and WAV encoding; /desktop/preload has the contextBridge.
  - /macos has the on-device transcriber and speech-helper.swift.
  - /browser has mic capture; /react and /react/styles.css have the mic button and unavailable reasons.
- **Known 0.7.8 bugs, fixed in 0.7.9:**
  - the Space-hold rule arms on a whitespace-only draft and isn't cancelled by IME composition;
  - capture has no cancel() and no guard for a mic permission granted after release.
- **For Jenzi V1:** mic button only, with no Space-hold. Work around the cancel and late-permission bugs in ONE isolated wrapper (`voice-jini078.ts`), deleted when 0.7.9 lands.

## Terminal renderer
Neither Tovu nor Jini has an ANSI/xterm renderer; only Jini daemon/src/http/terminals.ts (HTTP, no UI). If Jenzi builds one, build it as a reusable Jini-style UI piece wired to that endpoint, and tell tovu-04 so it can be queued for Jini.

## (i) Plugin registry
- **Regular plugins:** on/off state is in SQL (the plugin_activations table on the site kernel, SQLite by default; W/features/plugin-runtime/repo.sqlite.ts). Packages are files under <site>/plugins.
- **activations.json** is for agent plugins only (W/features/agent-plugins/layout.ts).
- **Jenzi follow-up:** replace features/plugins' home-made JSON registry and folder reader with @jini-ai/plugins/host:
  - PluginActivationRepoPort and InMemoryPluginActivationRepo;
  - /host/node, which reads the plugin folders;
  - /host/sql pluginActivationRepoFor(kernel, table).
- **Not yet installed in Jenzi:** @jini-ai/plugins, @jini-ai/provider-plugins, @jini-ai/devops, @jini-ai/user-management, @jini-ai/voice.
