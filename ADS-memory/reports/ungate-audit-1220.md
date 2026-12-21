# Jenzi plugin and tool gate audit

The first table records the original audit on `82776deb`. The follow-up table records the owner’s decisions against the branch incorporating `ac9263bd`.

| File:line | What it gates | Allowed gate? | Action |
| --- | --- | --- | --- |
| features/plugins/src/manifest.ts:18 | Unknown keys in the Jenzi HTML plugin manifest | no | Accept forward-compatible keys and continue validating known fields. |
| features/plugins/src/sqlite-store.ts:113, features/plugins/src/memory.ts:21 | New HTML plugin activation | no | Install enabled and update the live activation cache. |
| features/agent-plugins/src/jini-store.ts:73 | New owner-installed agent plugin activation | no | Enable new plugins and retain linked-provider reconciliation. |
| apps/shell/server/agent-guidance.ts:226 | Bundled Design Taste starts disabled | no | Seed enabled using Jini and respect explicit owner toggles. |
| ADS-memory/governance/constitution.md:71 | Generic fail-closed example in standing rules | no | Replace with the owner rule and update active plugin guidance. |
| apps/shell/server/composition/observability-routes.ts:32, features/app-backend/src/server/auth.ts:119 | Owner authentication and local-owner sign-in capability | yes | Keep owner and account isolation. |
| features/chat/src/server/agent.ts:146 | Credential inheritance in agent child processes | yes | Keep the credential boundary. |
| features/plugins/src/manifest.ts:52, features/agent-plugins/src/zip.ts:32 | File path and archive containment | yes | Keep traversal, symlink and file validation. |
| features/shipping/src/server/github.ts:44, features/shipping/src/server/cloudflare.ts:56, features/skills/src/site-host.ts:37 | Outbound request and SSRF policies | yes | Keep URL and network destination validation. |
| evals/lib/opencode-receipt.mjs:68 | Session receipt projection | yes | Keep metadata projection to protect private transcripts. |
| apps/shell/server/composition/observability.ts:115 | Telemetry export | yes | Keep consent-first tracking. |
| apps/shell/server/composition/installed-extension-tools.ts:90, features/agent-plugins/src/service.ts:75 | Approval for external side effects and uninstall | yes | Keep approval for spend, post, send and delete. |
| features/agent-plugins/src/jini-store.ts:18, features/skills/src/site-host.ts:38 | Archive expansion and HTTP response sizes | yes | Keep megabyte-scale resource bounds for untrusted data. |
| features/agent-plugins/src/jini-store.ts:28,52 | Skills-only plugin host and unavailable network/MCP ports | UNSURE | Identify a guarded Jini host path that preserves SSRF protection and approval before enabling. |
| features/agent-plugins/src/jini-store.ts:94 | Installed skill eligibility, bundled digest and version checks | UNSURE | Distinguish duplicate routing and source containment from the Jini eligibility policy. |
| apps/shell/server/composition/installed-extension-tools.ts:41,71 | Write effects on guide and installed skill tools | UNSURE | Check whether Jini registrations carry the required approval before broadening effects. |
| features/integrations/src/federation.ts:35,72, apps/shell/server/composition/installed-extension-tools.ts:122 | MCP runtime grants, reload readiness and catalog visibility | UNSURE | Separate user intent and side-effect approval from Jini's admission and connection state. |
| apps/shell/e2e/dock-parity.test.mjs:669, apps/shell/e2e/agent-launch-safety.test.mjs:264 | Jini disables native Codex plugins, apps and skill MCP dependency installation in bounded launches | UNSURE | Check whether these CLI flags can be decoupled from native permissions and session isolation upstream. |
| features/chat/src/server/engine-admission.ts:23,100, evals/lib/run-suite.mjs:288 | OpenCode isolation, model lock and eval spend lease | UNSURE | Separate product availability from isolated credentials and spend controls. |
| features/appearance/src/shared/theme-package.ts:124, features/appearance/src/react/hooks.ts:145 | Small theme package limits | UNSURE | Jini supplies the limits. Review an upstream increase with CSS and font validation intact. |
| features/app-backend/src/server/member-site.ts:74, apps/shell/server/composition/slices/chat.ts:114 | Member site results and PDF page limit | UNSURE | Check Jini pagination and bounded extraction APIs before adjusting. |
| development/ci/check-tool-coverage.mjs:28 | CI test evidence exception list | UNSURE | This constrains CI coverage and has no effect on runtime tool availability. |
| apps/shell/server/chat-edit-policy.ts:15 | Persisted owner choice to disable chat edits | UNSURE | Starts enabled. Preserve the existing owner choice pending clarification. |
| apps/shell/server/project-tool-policy.ts:125,212 | Operation-specific confirmation for downloads and AI settings | UNSURE | Check which cards protect spend or security-sensitive settings before changing runtime behavior. |
| features/plugins/src/testing/index.ts:64, features/agent-plugins/src/service.ts:76 | Disabling a running plugin before uninstall | UNSURE | Check lifecycle cleanup and concurrent calls before consolidating removal under approval. |

The pinned Jini agent tool parser (0.7.31) accepts unknown declaration keys and drops fields it does not recognize, including `purpose` and `metadata`. Its capability session also enforces credential redaction and revocation. These findings come from the published package. `ADS-memory/briefs` is absent on the audited revision.

## Owner follow-up

“Do not restrict anything unless I say, because it's going to cause failures that we don't understand.”

| File | What it gates | Owner decision | Result |
| --- | --- | --- | --- |
| features/agent-plugins/src/jini-store.ts, apps/shell/server/agent-guidance.ts | Plugin networking and MCP provisioning | Remove hard disable with SSRF and cards | Plugin archives use Jini DNS-pinned HTTPS with private destinations and embedded credentials rejected. JINI BUG. Durable MCP provisioning still needs a host adapter with grant revocation and action approvals. |
| apps/shell/server/composition/installed-extension-tools.ts | Guide registrations reject non-read effects | Allow writes with cards for spend, post, send and delete | Guide registration accepts writes. Jenzi-owned effects and Jini destructive metadata use the normal owner card. Unclassified writes require approval. The regression covers send and ordinary write. |
| features/app-backend/src/server/member-site.ts | Published records capped at 100 | Remove | Stream the existing response shape in 100-row database pages with backpressure. No total row ceiling. |
| apps/shell/server/composition/slices/chat.ts | PDF extraction stops at page 100 | Remove | Jini reads sequentially with a named 10,000-page processing ceiling. Existing attachment text and byte budgets remain. |
| features/plugins/src/sqlite-store.ts, features/agent-plugins/src/service.ts | Enabled plugins cannot be uninstalled | Remove | Remove enabled owner-installed packages through existing delete approval. Explicitly shipped Agent plugins still have a Jini lifecycle removal restriction. |
| features/agent-plugins/src/jini-store.ts | Origin, activation, linked provider, and digest eligibility for skill reads | Remove | Reading an installed skill uses Jini’s contained file reader directly. |
| features/chat/src/server/engine-admission.ts, evals/lib/run-suite.mjs | OpenCode runtime model, profile, and eval lease | Remove product restrictions and queue lease | Runtime model and effort refusals removed. Isolated profile and external coordinator lease remain pending an isolated ordinary profile and a safe queue contract. |
| features/appearance/src/shared/theme-package.ts, features/appearance/src/react/hooks.ts | Theme CSS, manifest and font bounds | Generous configurable bounds | Jenzi’s aggregate font budget defaults to 1 MB and the host can set JENZI_THEME_FONT_BYTES up to 8 MB. JENZI_THEME_COUNT defaults to 256 and supports up to 1,024. JINI BUG. Jini’s shared CSS and 16 KiB manifest bounds remain. |
| apps/shell/server/project-tool-catalog.ts, apps/shell/server/project-tool-policy.ts | Ordinary lobby/workspace catalog and authorization partition | Remove caller filter | Shared catalog and registration dispatch for ordinary owner chats. Context prerequisites and protected release, read-only and repair scopes remain. |
| features/integrations/src/federation.ts, apps/shell/server/composition/installed-extension-tools.ts | Remote MCP grant revocation and catalog readiness | Keep revocation | The catalog uses currently registered descriptors during reload. Grant and principal rechecks remain. |
| development/ci/check-tool-coverage.mjs, apps/shell/server/chat-edit-policy.ts | CI test exception list and explicit owner chat-edit setting | Keep | Unchanged. |
| apps/shell/server/workspace-approvals.ts, apps/shell/server/api.ts | Who answers approval cards | Test-only self-approval off by default and record actor | Tracked in Jenzi PR #63 with the default-off test switch and actor attribution from Jini 0.7.34 (#364). |
| apps/shell/server/local-access.ts | Local lock/unlock | Agent may control local access without getting secrets | The agent uses settings.local_access.set in ordinary and Jenzi-wide read-only chat. The existing owner-authorized unlock flow and raw-token protections remain. |
| apps/shell/server/project-tool-policy.ts | Confirmation on downloads and AI settings | Limit cards to owner policy and retained security | Existing cards remain pending effect classification and flow verification. |
| apps/shell/e2e/agent-launch-safety.test.mjs | Jini’s bounded native CLI plugin and app flags | Remove product restrictions only | JINI BUG. The published launch policy bundles these flags with sandbox and credential isolation. |

### Recheck of the original eight allowed rows

| Protection | Follow-up result |
| --- | --- |
| Owner-route auth | Keep. |
| Child-process credential isolation | Keep. |
| Traversal and archive containment | Keep. |
| SSRF destination validation | Keep. |
| Receipt redaction and metadata projection | Keep. |
| Consent-first telemetry | Keep. |
| Spend, post, send and delete approval | Keep. Enabled-plugin uninstall uses the existing delete approval. |
| Archive and HTTP resource ceilings | Existing archive expansion and HTTP response budgets remain bound to Jini archive and guarded network processing. Relaxing them remains pending upstream streaming and resource-budget controls. |

## Follow-up from main after PR #60

| Path | Change | Boundary retained |
| --- | --- | --- |
| Agent Plugins and Integrations composition | Plugin declarations provision disabled, grant-free anonymous HTTPS roster rows. Existing rows are never adopted or overwritten. Install, activation, and boot reconcile the roster. | The owner enables the endpoint and grants access. Plugin HTTP uses DNS pinning and refuses private addresses and redirects. No manifest leads to process launch or credential forwarding. |
| Release and Preview repair chat | Ordinary release and repair chat use the same tool catalog and execution policy as other owner chats. | The private release browser still belongs to the release claim. Repair keeps its revision and path validation. Approvals, authentication and explicit owner settings remain. |
| OpenCode | Replaced the fixed eval directory and coordinator lease refusals with profile-owned XDG roots and Jini’s local-user file-lock queue. | Project configuration is disabled, credentials go only to the selected child, waits remain cancelable, and cleanup is checked before the queue advances. The coordinator’s separate cross-product queue is optional. |
