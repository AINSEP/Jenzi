# Suite sweep follow-up — Cloud prerequisites

The baseline is Jenzi `07e2519`. It accounted for all 72 top-level shell E2E files. The tests use one file per process, the disposable Cloud home, workspace-only scratch, and the pinned local Playwright browser.

## Whole files not run

- Native Electron, display, or speech bridge — `desktop-cdp`, `desktop-linked-compat`, `sidebar-reorder`, `voice-input`. No Electron binary or display was available. `instance-ports` needs Electron as well as a real Expo runtime.
- Signed-in provider — `linked-agent` needs a real authenticated Anthropic provider.
- Real Expo SDK or linked starter Expo dependencies — `design-export`, `expo-phone`, `linked-board-actions`, `linked-board-fields`, `linked-board-rule`, `linked-demo`, `linked-preview-browser`, `phone-qr`, and `phone-qr-verify`. The standalone SDK directory was absent. The linked starter's offline `npm ci` returned `ENOTCACHED` for `@jini-ai/ui`. Its checked-in manifest specifies UI 0.7.8 while its lockfile root still lists 0.7.5. `phone-qr-verify` also has a macOS-only desktop case.

## Mixed files and remaining prerequisites

- Ran the browser-only `memory-chip` cases, excluding five that require Electron. Ran the offline cases in `observability-generated`, `preview-status`, and `show-the-result`, excluding one real linked Expo case per file.
- Six baseline case skips were built into their files. Two macOS brand checks, three real-provider engineering checks, and the Preview restart case that requires a separate static-profile checkout.
- The seven-plugin tests need the reviewed payload at Jini commit `6d91ed0486d2fd42772ae5f8db52610e7a8bb8ae`. The installed Jini checkout does not contain it and the GitHub remote returned `not our ref` for that exact commit. Make that reviewed payload available through `JENZI_AGENT_PLUGINS_DIR` and rerun the affected Agent Plugins and Engineering Guidance cases. Do not substitute different artifacts or change the digest pins.
- Provision an approved linked starter lockfile and offline SDK cache, then rerun the Expo exclusions in a disposable profile. Rerun the Electron exclusions with the project's native prerequisites. Do not enable a live provider merely to make this offline sweep green.

## Setup corrections verified

- Run Design board, Design memory, Design recreate, and the two-tab Trash case with profiles outside the Jenzi checkout but still under `/workspace`. Their storage fences are working as intended. Design's separate guard test and the Trash suite passed as well.
- Agent Plugins needs an explicit shell port inside its private range (this run used 5460–5469). With the corrected settings it passed 17 of 19 TAP results. The seven-payload roster and Design Taste cases remain unavailable. The Engineering Guidance targeted cache check passed twice and its full file still had five TAP failures tied to the unavailable reviewed payload.
- Give Preview Storage port 5421 inside 5421–5429. Use npm on PATH for the Preview Package tests with their local registry, and keep the exported-entry listener reachable in Observability Generated. Each of those files passed on rerun, excluding Observability's Expo case.
- Cross-page journeys need their named `ADS-memory/.local-artifacts/cross-page-evals` root and 5700–5709 range. The refreshed upstream file exited cleanly with four passes and two TODOs.
