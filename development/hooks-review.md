# React hook review

Oxlint 1.95.0 reported 103 diagnostics on the initial scan. Two rules can describe the same effect. The counts include tests and fixtures.

| Rule | Findings |
| --- | ---: |
| set-state-in-effect | 17 |
| exhaustive-deps | 30 |
| exhaustive-effect-dependencies | 37 |
| rules-of-hooks | 19 |
| no-deriving-state-in-effects | 0 |

## Ranked candidates for reproduction

These are static findings. Confirm the behavior with controlled request timing before changing an effect.

### State updates in effects

1. **A draft error can appear in the wrong chat.** In `apps/shell/src/app/hooks.ts:37`, switching the dock clears the notice once. A draft still waiting on the previous chat can reject after that reset and write the notice back at line 56. Switch projects while opening a draft and delay the rejection.
2. **Reopening the dock can restart a completed lookup.** In `features/chat/src/react/hooks.ts:627–640`, the checked scope controls the loading indicator. The effect at line 629 still sets the requested scope whenever visibility makes the lookup wanted again. After an empty lookup, close and reopen the dock while another window creates an idle chat. A second lookup can select that chat without showing the loading state.
3. **The first status request can overlap a manual refresh.** In `features/store-publishing/src/react/hooks.ts:21`, the panel starts with busy false and sets it during the mount effect. The refresh button initially renders enabled. Check whether a first-frame click can start a second read. The sequence check protects the displayed result but does not cancel the earlier request.

### Missing dependencies

4. **A phone preview can miss a pending share.** In `features/preview/src/react/phone-preview.hooks.ts:125–132`, a new session arriving while a stream is active fails the current-controller guard. Clearing the controller at line 113 does not itself trigger the effect. Check a handoff where the stream ends without a distinct state transition. Adding the freshly created open function would rerun the effect on every render.
5. **Preview visibility can get out of sync.** In `features/preview/src/react/preview.hooks.ts:102–119`, the decision to send a hide depends on the last acknowledged phone state. If the panel hides before the phone acknowledgement arrives, cleanup discards that acknowledgement and the guard can skip the hide. Delay the acknowledgement and compare host visibility with the hidden panel. Adding the missing value alone cannot recover a discarded response.

## Request loop risks

- `features/app-backend/src/react/hooks.ts:73,120,209` reads request functions and controls recreated by the shell. The owner and status panels already remount on identity changes. Adding the local update function to the status effect can restart the request on each busy or result update.
- `features/store-publishing/src/react/hooks.ts:21` also reports a missing send function. Each render creates a new function, and its status response sets state. Adding it directly can repeat status reads indefinitely.
- `features/agent-plugins/src/react/hooks.ts:95–99` encodes the plugin, archive and path in the read key. The dependency warnings here do not demonstrate a stale file read.

## Maintaining the inventory

Run `node development/ci/check-hooks.mjs` from the repository root after installing dependencies. The comparison counts occurrences by rule, path, diagnostic details and a digest of the trimmed first labelled source line. Moving that line leaves the identity intact. Editing the line can require review even when the warning text stays the same. Remove resolved entries from `development/hooks-baseline.json` when prompted.
