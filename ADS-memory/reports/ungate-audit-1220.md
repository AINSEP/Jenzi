# Jenzi plugin and tool gate audit

Locations refer to the `origin/main` revision audited. Counts by table row: 5 removal candidates, 8 allowed, 12 unsure.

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
