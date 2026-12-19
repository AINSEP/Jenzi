# One-session eval suite

Branch `jenzi/cloud-suite-1218`. Review and Jenzi CI run against `jenzi/real-ai-evals-1211` in [PR #18](https://github.com/AINSEP/Jenzi/pull/18).

| Item | Status | Evidence |
| --- | --- | --- |
| 1. Shared runner | Done | `b472d1e` starts one disposable profile, one shell and one Chromium process. `f175401` factors suite admission and dry-run output. Each case uses a fresh Chromium context in that process. |
| 2. Reset and census | Done | `15eb453`, `5319376`, `888d6f8`, `3eb2f07` stop durable runs, cancel approvals, drain previews, remove disposable app/chat state and verify the server census. A dirty reset records the state, retries and skips dispatch for that case. |
| 3. Reports | Done | `90c5da7` preserves case evidence and adds a Markdown summary with status, duration and attempted turns. |
| 4. Suite cases | Done | `df87885` adds 15 Linux-eligible cases derived from existing evals and web, design, diagnostics and navigation portions of the stress-test plan. |
| 5. CI selftest | Done | `5970ec7` covers resource reuse and a dirty reset among three fake cases. `888d6f8` expands the fake census with Trash and preview views. |
| 6. README | Done | `c063b14`, `e65a5cf`, `888d6f8` cover invocation and isolation. |
| 7. Cloud setup | Done | `e06ed82` adds a headless browser and HTTP smoke check to the existing Node 24, pinned pnpm, frozen npm-package install and Playwright setup. The full setup smoke check was not launched in this job. |
| 8. Cloud task prompt | Done | `841ed75` specifies the branch, headless command, driver interaction and report-only push. |
| 9. External driver | Stopped on the published runtime | `e65a5cf` handles `JINI_EXTERNAL_DRIVER=1` and reports `external-driver runtime not installed` before shell startup. The pinned `@jini-ai/agent-runtime@0.7.28` package has no external-driver adapter export or `jini-driver` CLI. Jenzi needs the published adapter contract for runtime selection, loopback binding and generation of the per-run token. |
| 10. Mac or phone-QA cases | Done | `6c3cf00` excludes the six cases listed below on Linux. |

## Validation

- `pnpm exec tsrs -p tsconfig.json --noEmit` passed in `apps/shell` after correcting the Trash typing. It inferred the published readonly DTO directly.
- Scoped `pnpm exec oxlint` passed for the four changed shell files.
- The dry run printed 15 eligible cases and six exclusions. No local tests, live evals or builds were run.

## Jini reuse

- `evals/lib/session-suite.mjs` coordinates Jenzi scenarios, reset receipts and case results. The installed Jini agent-runtime package provides runtime adapters and discovery. Its exports and dist do not include a Jenzi scenario or reset orchestrator.
- `evals/lib/session-runner.mjs` uses Jenzi’s existing shell, browser, trace, approval and scenario helpers, which use Jini’s published packages. The installed Jini runtime exposes agent selection and tools, with no entry point for resetting a Jenzi app profile.
- `evals/lib/session-suite.selftest.mjs` supplies fake Jenzi lifecycle boundaries to the orchestrator. The selected workspace has no sibling Jini source checkout or `CAPABILITIES.md`. Package checks used `apps/shell/node_modules/@jini-ai/agent-runtime/{package.json,dist}` and `node_modules/.pnpm`.

## Cloud requirements

- The owner’s ChatGPT profile and existing Linux Codex Cloud environment named Jenzi, with package network access during setup.
- Node 24, the repo-pinned pnpm, a frozen install from npm and Playwright Chromium with system libraries. Setup checks the Jenzi shell over loopback in headless Chromium.
- A free shell port in 5820–5829 and an isolated profile. Cloud runs need no Mac, handset, API key or CI secret.
- An `eval/run-<date>` report branch and push access. Commit only the sanitized Markdown report. Keep raw evidence in the ignored artifact directory.

## Linux dry-run plan

```text
Dry run · one-session · external-driver · one profile and one Chromium · 420s per turn
react-todo · 2 turns · apps.create, workspace.write_files
lobby-web-then-app-chat · 2 turns · apps.create, workspace.write_files
title-and-colour · 2 turns · workspace.read, workspace.write_files
fix-syntax · 2 turns · workspace.write_files, workspace.build or workspace.preview_status
pinned-guidance · 2 turns · agent_plugin_expo_rn or execute_readonly_delegated_tool, workspace.write_files or execute_delegated_tool
preview-readiness · 2 turns · workspace.read, workspace.preview_status or workspace.web_logs
app-rename · 2 turns · workspace.read, workspace.rename_app
preview-refresh · 2 turns · workspace.write_files, workspace.refresh_preview or workspace.preview_status
package-audit · 2 turns · workspace.list_packages, workspace.read
build-diagnostics · 2 turns · workspace.build or workspace.check_code, workspace.preview_status or workspace.web_logs
design-signup · 2 turns · design.board.create or design.screen.add, workspace.write_files
design-compare · 2 turns · design.screen.duplicate, workspace.read
app-health · 2 turns · workspace.preview_status, observability.status or diagnostics.memory.get
navigation-context · 2 turns · workspace.read, shell.open_page or shell.page_context
second-edit-after-preview · 2 turns · workspace.read, workspace.write_files, workspace.build or workspace.refresh_preview
lobby-phone-then-app-chat · Mac or phone-QA only · JENZI_EVAL_HANDSETS and Expo Go on a real handset
lobby-both-beyond-the-starter · Mac or phone-QA only · JENZI_EVAL_HANDSETS, Expo Go, and a LAN address
expo-notes · Mac or phone-QA only · native iOS simulator controls and Expo Go bundles
web-adds-phone · Mac or phone-QA only · each native Expo Go bundle through a LAN QR
one-app-two-faces · Mac or phone-QA only · native Expo Go bundles through a LAN QR
phone-bundle-error · Mac or phone-QA only · JENZI_EVAL_HANDSETS and native phone bundles on the LAN
```
