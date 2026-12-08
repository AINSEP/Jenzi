# Jenzi Plugins + Agent plugins BUILD

Built against Jini 0.7.8 with the Coordinator's cuts. Both Add-ons pages use Jini rows and controls. Only Integrations remains Soon. No git operations or upstream edits.

## Files changed

- Workspace — `pnpm-lock.yaml`, `apps/shell/package.json`, `features/{plugins,agent-plugins}/package.json`, `features/plugins/tsconfig.json`.
- Shell server — `server/{api.ts,start.mjs,project-tools.ts,tool-parity.ts,agent.ts,agent-guidance.ts}`, `server/composition/slices/{plugins,agent-plugins}.ts`, `server/composition/bridges/plugins-agent-plugins.ts`, and `server/guides/how-jenzi-works/skills/how-jenzi-works/SKILL.md` under `apps/shell/`.
- Shell renderer — `src/app/{Shell.tsx,hooks.ts,history.hooks.ts}`, `src/composition/slices/{plugins,agent-plugins,plugin-kit}.tsx`, `src/shared/{api,contracts,shell-pages}.ts`, `src/features/add-ons/{copy.ts,index.tsx}`, `src/features/settings/i18n.ts`, and `src/styles/pages.css` under `apps/shell/`.
- Plugins slice — `features/plugins/src/{admin-surfaces-jini078,file-store,folder,index,manifest,memory,ports,service,surfaces,tools}.ts`, `react/{hooks.ts,index.tsx}`, `testing/index.ts` and the seven `src/__tests__` files below (some are source-extension-only).
- Agent slice — `features/agent-plugins/src/{index,jini-store,manifest,memory,service,tools,types,zip}.ts`, `react/{client.ts,hooks.ts,index.tsx}`, `testing/{contract,index,jini-harness,memory-harness}.ts`. Removed the unused `provider-file.ts` stand-in.
- E2E — `apps/shell/e2e/{action-fixture,sandbox-shell,agent-plugins.test,tool-parity.test,shell-nav.test}.mjs`, `apps/shell/e2e/fixtures/agent-plugins/`, `features/plugins/e2e/{iframe-isolation.spec,plugins-app}.mjs`, `features/plugins/e2e/fixtures/probe-widget/`.

## RED → GREEN

Evidence logs under `ADS-memory/.local-artifacts/plugins-scratch/`. Browser E2Es use `node --test --test-concurrency=1 <file>`. The linked, bundled, validation and local ZIP cases passed with the same `--test-name-pattern` as RED. Heavy commands waited for load ≤16 and the shared lock.

| Case | RED | GREEN |
| --- | --- | --- |
| Iframe sandbox and declared actions | `plugins.install: {"error":"Unknown tool."}` (400); after dispatch landed, `screens need <AdminKitProvider…>`. | `✔ an enabled plugin runs in the Jini sandbox and only declared actions work`. |
| Linked switch, Jini lock and Back | `plugins.install: {"error":"Unknown tool."}`; then the same missing AdminKit when rendering rows. | `✔ the regular switch mirrors the agent face and its lock focuses the regular plugin`. |
| Existing request ceiling | `'Request is too large.'` did not match `/512.?000 bytes/`. | `✔ Agent plugins reports the existing request-size ceiling`. |
| Oversized local ZIP | A >512,000-byte ZIP published `large-plugin`; error code was `undefined`. | `✔ Agent plugins refuses an oversized local ZIP before installing it`. |
| Bundled guidance protection | `The management list must recognize the reviewed guidance digest`, got `operator-installed`, expected `bundled`. | `✔ boot-seeded guidance is bundled and cannot be uninstalled`. |
| Wrapper unit: “shows nothing for a disabled plugin and serves nothing” | `expected { surfaceId: 'main', …(3) } to be undefined`. | Same `surfaces.test.ts` passes all 6. |
| Wrapper unit: “fails closed when a declared asset is missing or resolves outside the installed root” | `expected { ok: true, …(2) } to match object { ok: false, reason: 'not-found' }`. | Same file passes, including direct dispatch refusal and Jini headers. |
| Manifest/ZIP contract | Unsupported schema already failed through Jini lifecycle. No product RED claimed. | Exact 1.0.0 preflight plus Jini validation; existing ZIP path/symlink refusal left no installed record. |

## Verification in requested order

| Test file | Result |
| --- | --- |
| Plugins `registry.contract.test.ts` | 18 passed |
| Plugins `file-adapter.test.ts` | 1 passed |
| Plugins `folder.test.ts` | 4 passed |
| Plugins `service.test.ts` | 4 passed |
| Plugins `tools.test.ts` | 5 passed |
| Plugins `hooks.test.ts` | 4 passed |
| Plugins `surfaces.test.ts` | 6 passed |
| Agent plugins `manifest.test.ts` | 12 passed |
| Agent plugins `conformance.test.ts` | 5 passed |
| Agent plugins `service.test.ts` | 14 passed, including ZIP path and symlink refusal |
| Agent plugins `hooks.test.ts` | 4 passed |
| `iframe-isolation.spec.mjs` | 1 passed |
| `agent-plugins.test.mjs` | 7 passed |
| `tool-parity.test.mjs` | 2 passed |
| `shell-nav.test.mjs` | 5 passed |
| `engineering-guidance.test.mjs`, pinned case only | Failed on Expo skill lookup (HTTP 404 `UNKNOWN_TOOL`); all 5 approval assertions passed |

Typechecks — Plugins, Agent plugins and shell all pass. pnpm installed the workspace links and declared dependencies and reused cached packages.

## Desktop and gaps

- Tovu reference viewed read-only. Desktop on 5460 with private CDP on 5469 passed sidebar order, folder install, regular enable, sandboxed view, linked lock/focus/Back and scripted Agent plugins landing.
- Both pages and applied state persisted on warm restart with no duplicate guide. Disabled the regular plugin, verified its face switched off, and removed both through Jini owner confirmations. Stopped only the disposable desktop.
- Screenshots in `ADS-memory/.local-artifacts/plugins-scratch/shots/` — `01-plugins-open.png`, `02-agent-plugins-linked.png`, `03-provider-focused.png`, `04-agent-landing.png`, `05-warm-plugins.png`, `06-warm-agent-plugins.png`, `07-agent-plugin-removed.png`, `08-plugin-removed.png`.
- Deferred `agent_plugins.read_skill`. User-installed skills can be managed and listed, but are not delivered to the in-app agent. The reviewed guidance pin filter was unchanged.
- The engineering pin requires reviewed v0.3.0. The sibling source is v0.4.0 and the installed Jini payload is v0.2.1. No pin or digest was changed.
- Test-only isolation moved the fixture agent working home outside the source tree (and the existing workspace-chat navigation fixture’s data), because Jenzi refuses to launch CLIs inside its source tree. No owner profile was used.
- No Marketplace or MCP provisioning, no production surface actions or link grants, no ZIP-body expansion, and no extra mirror queue. The temporary wrapper is still needed on 0.7.8.
