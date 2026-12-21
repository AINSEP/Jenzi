# Jenzi Plugins and Agent plugins: research and design note

Software Architect(Execution), 2026-12-07. Design only, nothing built. Read-only on Jini, Tovu and Jenzi source.

## 1. The spec
- Name: Agent Plugins Specification, v1.0.0 (published; Jini README says published 2026-08-06; 1.1.0 is a working draft, and Jini accepts later 1.x manifests).
- Canonical: github.com/agentplugins/agent-plugins-spec (`spec/1.0.0.md`, `schemas/`), schema ids under https://agent-plugins.org/schemas/1.0.0/ (`plugin.schema.json`, `mcp.schema.json`). Secondary: Google blog (linked in Jini README), Vercel "agent plugins", Composio guide. I fetched the raw 1.0.0 text; the repo and agent-plugins.org front pages were not opened.
- Not Claude Code's plugin format. v1 holds ONLY skills (Agent Skills `SKILL.md`) and MCP servers. Hooks, commands, agents, rules and LSP are out of scope. agentskills.io is the skill format inside it.
- Layout: `plugin.json` (required), `skills/<name>/SKILL.md`, optional `mcp.json`, optional `<reverse-domain-namespace>/` client extension dir.
- Required fields: `$schema` (must equal the 1.0.0 plugin schema URL) and `name` (1-64 chars, lowercase letters/digits/hyphens/periods, start and end alphanumeric, no doubled `-` or `.`).
- Optional: `version`, `description`, `author{name,email,url}`, `homepage`, `repository`, `license`, `keywords`, `extensions{<namespace>:{...}}`. Closed schema: unknown top-level fields are reported and ignored; other violations reject.
- Security (spec): paths must stay inside the plugin root (symlinks too); no sandbox for plugin subprocesses; non-loopback MCP must be HTTPS; no secrets in `headers`/`env`. Permissions, signing and sandboxing are explicitly undefined; each client decides.

## 2. What Jini already provides (reuse before writing)
Agent plugins, `@jini-ai/agent-plugins` (0.7.8 pinned in Jenzi):
- Validate: root `validatePluginManifest`, `isPluginManifest`, `isMcpManifest`; `/manifest` `parseAgentPluginManifest`, `parseAgentPluginMcpConfig`, `readAgentPluginExtension`.
- Install/enable lifecycle: `/lifecycle` `createAgentPluginLifecycle`, `createAgentPluginLayout`, `createAgentPluginActivations` (install, activate, uninstall with locks, digests, trust, MCP provisioning ports). `/lifecycle/yauzl` ZIP reader; `/folder-zip(/node)` pack a folder; `/site/set-enabled`, `/site/install-upload`, `/site/install-tool` (node).
- Tools for the AI: `/lifecycle/host-tools` `buildAgentPluginToolRegistrations`, `createAgentPluginToolGate`, `loadInstalledAgentPluginToolSources` (already used by Jenzi `agent-guidance.ts`).
- State: `/persistent-state` `createPluginMemory`, `pluginStatePaths`. Node effects: `@jini-ai/node-adapters/agent-plugins` `createNodeAgentPluginEffects`.
- Admin UI: `@jini-ai/admin/agent-plugins` (+`/react`, `/adapters/http`, `/adapters/memory`, `/conformance`), and `@jini-ai/admin/screens/plugins/agent-plugins-binding` `createAgentPluginsBinding`.
- Link to a regular plugin: `/site/provider-plugin-link` `bindProviderFacePorts`; the link is `plugin.json` -> `extensions.jini.providerPlugin: "<regular-plugin-id>"` (e.g. posthog -> analytics-posthog).

Regular plugins, `@jini-ai/plugins` and `@jini-ai/admin`:
- `@jini-ai/plugins/host` (universal) manifest `jini.plugin.json`, claim conflicts, activation, quarantine, hooks, uninstall policy; `/host/node` discovery, install, integrity, import; `/host/worker` Tier-2 worker protocol; `/host/sql` activations (`plugin_activations`); `/glue` capability gate; `/host/node/archive-reader` bounded ZIP.
- Admin: `@jini-ai/admin/screens/plugins` `createPluginsBinding` plus Plugins screen pieces (rows, add panel, remove dialog, file modal).
- Gaps, stated plainly:
  - Jini has no HTML/JS browser-extension plugin runtime: `@jini-ai/plugins` is server-side CMS plugins (routes, tools, widgets, hooks in Node). Its own API.md says client JS needs an owner amendment, Tier-3 has full in-process access, and the hardened worker is a TODO. Searched `plugins/{README,API}.md`, `plugins/src/host|runtime|react|site`, `ui/renderers`.
  - Jini has no iframe sandbox for user-supplied HTML/JS plugins: `@jini-ai/ui/renderers` gives sandboxed HTML previews only (artifacts), and `@jini-ai/sandbox/node-worker` is per-call Node worker execution. Searched `sandbox`, `ui`, `plugins/src/react`.
  - Jini has no local-desktop host for add-ons: the historical Jenzi backlog (current in JPL) says planned for Jini 0.7.9 as four lanes (admin binding/route mount for non-Express host, local add-on host, management-to-chat bridge, external-MCP assembly). Not in 0.7.8.
  - Jini's `plugins/host` Express/SQL path assumes a CMS site; Jenzi has no Express host or Postgres. `/host/sql` needs a `StorageKernel` adapter.

## 3. Tovu's model
- Screens: `apps/admin/src/features/plugins/Plugins.tsx` (regular) and `AgentPlugins.tsx` (agent); hooks under `features/plugins/hooks/` (`plugins-dependencies.hooks.ts`, `agent-plugins-dependencies.hooks.ts`, `use-plugins.hooks.ts`, `use-agent-plugins.hooks.ts`); routes in `apps/admin/src/lib/addons-routes.ts`: `/addons/plugins` and `/addons/agent-plugins` (under the Add-ons section, with Skills and Integrations). Both sit in one admin feature folder but are separate screens, ports and hooks.
- Link: the agent plugin's `plugin.json` carries `extensions.jini.providerPlugin`. The Agent screen row (`AgentPluginLinkedLock` in Jini admin) shows the state word plus a padlock, tip "This is both an agent plugin and a regular plugin. It can only be turned on in the Plugins page"; pressing it goes to `/addons/plugins?tab=installed&plugin=<id>`. The Plugins screen has the real switch.
- Enable state: regular in `plugin_activations` through `@jini-ai/plugins/host` (Tovu website server, `setPluginEnabled` route); agent plugins in per-workspace activation JSON (`createAgentPluginActivations`, `setAgentPluginActivation` under the workspace root). Provider links reconcile the agent plugin's activation from the regular plugin's (`reconcileFace`, `isFaceActive`).
- Asked tovu-04 for the full combined-plugin story (the historical Jenzi backlog (current in JPL)); not yet answered, so the reconcile-direction detail above is read from Jini source only.

## 4. Jenzi today
- `apps/shell/src/features/add-ons/{index.tsx,copy.ts}`: two `BeingBuiltPage` "Soon" pages (PluginsPage, IntegrationsPage); routes `/plugins`, `/integrations` in `shared/shell-pages.ts`.
- `server/agent-guidance.ts`: pins three bundled agent plugins (software-engineering 0.3.0, ui-ux-design 0.7.1, how-jenzi-works 1.4.0) via `createAgentPluginLifecycle` (`productName: 'Jenzi'`, `extensionNamespace: 'jini'`), layout at `<dataDir>/agent/guidance`; digests checked; tools `agent_plugin_<id>`. No user install, no enable UI; `seededEnabledPluginIds` is empty.
- Root `package.json`: `@jini-ai/agent-plugins` 0.7.8. The private lessons tracker (JPL) records the seven-plugin split, including separate software-engineering, React and Expo agent plugins from the ai-dev-shop-6e job, and the Plugins and Agent Plugins work.
- `pnpm-workspace.yaml` already globs `packages/*` but says "adding `packages/<x>` asserts x must NOT be a Jini package". Fine here: the slices are Jenzi's own.

## 5. Playbook rules that apply (own words)
See the private ai-app-template (path in CLAUDE.local.md). Applying only: (a) first ask whether it could be a skill or agent plugin, a slice is for durable state or policy; (b) features are their own workspace packages under `features/*`, each with one public `index.ts`, optional `./react`, `./testing`, at most five subpaths, never importing another feature, the app, or Electron; (c) slices know no transport: they export a zod-checked tool catalog, and the app's one dispatcher mounts it (UI/AI parity); (d) ports with memory doubles and shared contract tests; (e) shells get contributions through composition, never importing features directly, and cross-feature glue lives in `bridges/<a>-<b>.ts`; (f) one composition file per slice; (g) React state in `hooks.ts`, hooks injected; (h) private source condition `"@jenzi/source"` only in private packages.

## 6. Proposed Jenzi shape
Two feature packages, no shared code between them; the link lives in a bridge.

```
features/plugins/          @jenzi/plugins          (regular HTML/JS)
  src/index.ts  ports.ts  types.ts  tools.ts  service.ts  memory.ts
  src/react/{index.tsx,hooks.ts}      ./react
  src/testing/contract.ts             ./testing  (runPluginRegistryContractTests)
features/agent-plugins/    @jenzi/agent-plugins    (agent plugin spec)
  src/index.ts  ports.ts  types.ts  tools.ts  service.ts  memory.ts
  src/react/{index.tsx,hooks.ts}      ./react
  src/testing/contract.ts
bridges/plugins-agent-plugins.ts      the only place both are known
apps/shell/src/composition/slices/{plugins,agent-plugins}.ts
```
(Slices go under a new top-level `features/` or `packages/`; owner picks the folder, see Q1. The workspace glob must grow to include it.)

What the shell imports: only `@jenzi/plugins/react` (page component + `createPluginsSlice`) and `@jenzi/agent-plugins/react`, mounted at `/plugins` and `/agent-plugins`, plus each tool catalog into the existing dispatcher. `features/add-ons` shrinks to Integrations only. Server side the shell calls each package's `index` factory with injected ports.

`@jenzi/agent-plugins` reuses: `validatePluginManifest`/`parseAgentPluginManifest` (validation), `createAgentPluginLifecycle` + `createNodeAgentPluginEffects` + `createAgentPluginLayout` (install/enable/uninstall, ZIP and folder), `createAgentPluginActivations` (state), `createAgentPluginsBinding` plus `@jini-ai/admin/agent-plugins/react` (UI, if the 0.7.9 non-Express mount lands; otherwise Jenzi's own thin list built on Jenzi/Tovu CSS, never home-made layout). Existing bundled pins from `agent-guidance.ts` move in here as the "bundled" seed. Linked rows show state plus padlock, no switch.

`@jenzi/plugins` reuses: the manifest-and-activation idea only. Jini has no HTML/JS plugin runtime, no sandbox, and no local host (see section 2), so Jenzi writes: a small manifest (`jenzi.plugin.json`: id, name, version, entry html, optional `providerPlugin`-style `agentPlugin` id), a registry port (list/install/enable/disable/remove, JSON file under dataDir with file lock from `@jini-ai/platform/fs/file-lock`), and an iframe host (`sandbox="allow-scripts"`, no `allow-same-origin`, served from a Jenzi-owned origin path, postMessage bridge limited to a few named calls). Check first, before building: ask tovu/Jini whether 0.7.9's "local add-on host" lane already covers this, and whether any maintained iframe-sandbox library fits.

Linking: `bridges/plugins-agent-plugins.ts` reads the agent plugin's `extensions.jini.providerPlugin` (Jini's key, so bundles stay portable) and exposes `linkedRegularPlugin(id)` and `onRegularToggle -> reconcile agent activation` (`reconcileFace`). Agent screen consumes it as an injected prop; Plugins screen is the only toggle. Enabling a regular plugin also activates its linked agent plugin; disabling it deactivates it.

## 7. Minimum first version and failing tests first
V1: Agent plugins page lists the three bundled plugins from the lifecycle (enabled state, version, digest, files), install from folder or ZIP with spec validation, enable/disable (unlinked only), uninstall, error shown for invalid manifest. Plugins page lists installed HTML plugins, install from a folder with `jenzi.plugin.json`, enable/disable, remove, and runs one enabled plugin in a sandboxed iframe on its own page. Linked plugins show on both; only Plugins toggles. No marketplace, no MCP provisioning UI, no plugin-to-app APIs beyond one `ready` message.

Failing tests, in order (cloud-run per the machine rule; each test fails before its code exists):
1. agent-plugins contract: rejects manifest missing `$schema` or with bad `name` (`Upper_Case`, 65 chars, `a--b`); accepts the minimal `{ $schema, name }`; unknown top-level field is reported not fatal.
2. agent-plugins contract: install then enable then disable then uninstall against memory double and real lifecycle adapter; uninstall of an enabled plugin refused; path-escape ZIP and symlink rejected.
3. plugins contract: registry install/list/enable/remove; second install of same id conflicts; enabled state persists across a restart (file reload).
4. bridge: agent plugin with `extensions.jini.providerPlugin` is `linked`; enabling the regular plugin activates it; the agent port's `setEnabled` on a linked plugin refuses.
5. UI parity (hooks, then E2E): Agent page row for a linked plugin has no switch, shows padlock, and the padlock goes to `/plugins?plugin=<id>`; each button has a matching tool (iron rule), so the AI can list, install, enable and disable and the page reflects it.
6. sandbox E2E: enabled plugin iframe cannot read the shell's `localStorage`, cookies or parent DOM, and a disabled plugin renders nothing.
7. conformance: `features/*` check (no cross-feature import, no Electron, at most five subpaths).

## 8. Open questions for the owner
1. Folder: `features/*` as new top-level workspace dirs (playbook shape) or `packages/*` (already globbed)? The glob note says `packages/*` is "not Jini", which these are.
2. Wait for Jini 0.7.9's local add-on host and admin mount, or build against ports shaped like those lanes now (see JPL for current status)?
3. HTML/JS plugin power: UI-only widgets in an iframe, or may they call Jenzi tools (read files, run commands)? A first version should be UI-only; tool access needs approval cards.
4. Do user-installed agent plugins get spec-level trust (digest + path containment only), or a confirm card on install since the spec defines no permissions?
5. Should enabling a regular plugin auto-enable its linked agent plugin, as proposed (matches Jini `reconcileFace`)? Tovu-04's answer is still pending.
6. The "7-plugin" split (software-engineering, react, expo): should these three appear as bundled, non-removable rows, with expo auto-enabled for phone apps?
7. The playbook file is `docs/ai-app-template.md`, not `playbook/ai-template.md`; fix the memory pointer?

## 9. tovu-04's answer (2026-12-07): Tovu's combined-plugin model
- **Two records** linked by the face's `plugin.json` `extensions.jini.providerPlugin`. `readProviderPluginLink` (agent-plugins lifecycle/host-tools/identity:28-36) validates it against `^[a-z0-9][a-z0-9._-]{0,99}$`; a bad value only warns and means no link. The list row carries `providerPlugin`.
- **Source of truth:** the regular plugin's activation; in Tovu that is the `plugin_activations` row, unique on (workspace_id, plugin_id). The face's activations.json is a MIRROR.
  - `followProviderActivations` wraps the activation repo, so every save or delete of the provider runs `syncProviderFaces` (actor `system:provider-plugin`).
  - Boot also runs `syncProviderFaces`.
- **Server:** `setAgentPluginEnabled` throws `AgentPluginLinkedError` (code `AGENT_PLUGIN_LINKED`) for a face and writes nothing.
- **UI:** an agentic row with `providerPlugin` has no toggle. It shows `AgentPluginLinkedLock`, the Enabled/Disabled word plus a padlock tip, and links to `/addons/plugins?tab=installed&plugin=<providerPlugin>`.
- **Reuse:**
  - `@jini-ai/admin/screens/plugins/AgentPlugins` `bindAgentPlugins` plus `@jini-ai/agent-plugins/react`; components AgentPluginRow, AgentPluginLinkedLock, Plugins, PluginRow.
  - Link logic: agent-plugins `site/provider-plugin-link`, `site/set-enabled`, `core/provider-plugin-link`, `lifecycle/activation`.
  - Tovu wiring to copy (read-only): apps/website/src/features/agent-plugins/{provider-plugin-link,set-enabled}.ts, bootstrap.ts:47-57, composition/app.ts:227, and the admin-http routes plugins + agent-plugins.
- **Gotchas:**
  - The mirror is best-effort, not transactional; it's stale until the next boot sync.
  - `links()` throws when an id matches more than one non-bundled package, which blocks the boot sync.
  - A providerPlugin typo just means no link, with only a warning.
  - A "Soon"-maturity face gets the not-ready error before the linked error.

## 10. tovu-04 on Jini 0.7.9 (2026-12-07): use admin-surfaces for HTML/JS
The local add-on host lane has NOT started and has no date. It will not add a browser runtime. Jini ALREADY ships a sandboxed-iframe host for plugin UI: `@jini-ai/agent-plugins/admin-surfaces`, README at Jini packages/agent-plugins/src/admin-surfaces/README.md.
- The plugin's static files run in `<iframe sandbox="allow-scripts">`.
- Messages go over postMessage, checked by `validateAdminSurfaceMessage`, then handled by a host dispatcher. Only declared actions with schema-valid input are allowed.
- So Jenzi does NOT write its own iframe runtime. Send any exact gap to tovu-04 for 0.7.9.
- 0.7.9 admin-surfaces gaps queued by tovu-04 (headers export, user-installed containment, IPC port). Keep the Jenzi workaround in ONE isolated wrapper to delete later.

## 11. Live Tovu copy (2026-12-07)
How to run it, and its ports, are in .local-artifacts/tovu-copy-RUNNING.md. Screenshots are in .local-artifacts/tovu-admin-shots/ (mobile width).
- **Plugins** (/admin/addons/plugins): tabs Installed / Downloaded / Add a plugin / Marketplace (SOON). Each row shows name, version, "origin · tier · valid", Settings, an eye icon and Enable/Disable.
- **Agent Plugins** (/admin/addons/agent-plugins): the same tabs. Each row has a toggle, an eye icon and a trash icon. The banner reads "Only switched-on plugins reach the assistant's prompt". Built-ins can't be uninstalled.
- **Linked plugin** (Recharts, PostHog, OTel, Sentry):
  - It is listed on BOTH pages.
  - On Agent Plugins the row is greyed out. Its toggle is replaced by the state word and a lock icon, with the tooltip "This is both an agent plugin and a regular plugin. It can only be turned on in the Plugins page."
  - The lock links to /addons/plugins?tab=installed&plugin=<provider>, which focuses that row.
  - The row can still be deleted.
- The UI comes from @jini-ai/admin dist/screens/plugins: Plugins, PluginRow, AgentPlugins, AgentPluginRow, AgentPluginLinkedLock. REUSE these.
