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

## Reproduction results

The initial inventory above is historical. The baseline now has 98 findings. Tests in
`apps/shell/e2e/hook-races.test.mjs` mount React against controlled host responses.
The first run failed four cases. All five passed after the changes.

| Rank | Outcome | Evidence |
| --- | --- | --- |
| 1 | Fixed | Test line 41 reproduced a late rejection in the next dock. Only the current draft attempt can publish a notice in `apps/shell/src/app/hooks.ts:35–59`. |
| 2 | Fixed | Test line 65 saw another list and two transcript reads after reopening. `features/chat/src/react/hooks.ts:629–641` remembers successful completion. Failed reads can still retry on reopen. |
| 3 | Fixed | Test line 95 clicked during the first commit and saw two status reads. `features/store-publishing/src/react/hooks.ts:6` starts busy. Rerendering after settlement adds no request and a later click adds one. The mount effect at line 21 still uses the initial send function because identity changes remount the panel. |
| 4 | Needs a real run | Test line 119 passed before changes. Ending the first stream before its first frame changed starting to stopped, and the second share attached once. In `features/preview/src/react/phone-preview.hooks.ts:43,113–132`, cleanup follows identity changes and the state transition retries the guard. A missed handoff would need evidence of controller release without that transition. |
| 5 | Fixed | Test line 143 recorded only the phone request when its acknowledgement was held. `features/preview/src/react/preview.hooks.ts:102–120` tracks the sent intent. Hiding sends one hide and a late acknowledgement adds no request. |

### Other groups

Locations below refer to the reviewed revision after the fixes. Feature locations are relative to
`features/<feature>/src/react/` unless qualified. Both dependency rules can flag one site.

| Group and location | Outcome | Reason |
| --- | --- | --- |
| Fixture calls in `apps/shell/e2e` | Not a bug | Eleven calls to `sandbox-shell.mjs:42` set fixture ports and register cleanup. The callback in `project-history.test.mjs:72` runs a project operation. Neither uses React. |
| `features/appearance/src/server/appearance.ts:187`, `features/preview/__tests__/preview-errors.test.ts:22` | Not a bug | One is a settings callback. The other calls a hook with mocked React primitives that collect effects. |
| `apps/shell/src/composition/slices/workspace.tsx:45–46`, app-backend `index.tsx:62`, `records.tsx:72`, trash `index.tsx:11` | Not a bug | The receiving components invoke these injected hooks unconditionally at render time. Workspace calls both in order at `apps/shell/src/features/workspace/index.tsx:241,245`. |
| `apps/shell/src/app/hooks.ts:133,167,239,272`, `composition/slices/confirmation.hooks.ts:9` under the same shell source tree | Not a bug | Path changes reset scroll. Last app, return route and interrupted dock persist across navigation. Changing identity cancels the previous action. |
| `apps/shell/src/features/workspace/hooks.ts:206,213,285` | Not a bug | Navigation applies the requested tab and file. Explicit retries and preview revisions invalidate turn history. |
| agent-plugins `hooks.ts:52,95–99,150`, plugins `hooks.ts:111` | Not a bug | Controllers dispose or abort on replacement. The read key includes plugin, digest and path. Changing the enabled plugin clears the previous surface and ignores its late response. |
| app-backend `hooks.ts:73,120,209` | Not a bug | Owner, member and status reads follow identity, section and explicit retries. Cleanup aborts the old request. Recreated request wrappers would repeat reads on result updates. |
| chat `approval-hooks.ts:134`, `hooks.ts:194,460,470,627,734`, `retry-turn.ts:107` | Not a bug | Pruning only writes when offers disappear. Thread and selection changes invalidate old senders. Settings revision, active chat and refresh tick signal permission refresh, completed restore and list reload respectively. |
| chat `hooks.ts:768,1129–1130`, `index.tsx:221`, ai-providers `hooks.ts:75,159` | Not a bug | Callbacks track the methods they call. Transport inputs are listed individually and the active thread comes from a ref. Disabling inventory cancels its scan. |
| design `hooks.ts:97,373–375`, `board-renderer.hooks.ts:12` | Not a bug | Restarting polling clears errors. The stable surface reports scene changes separately from snapshot updates. Switching boards clears measurements. |
| preview `expo-readiness.hooks.ts:12,23`, `expo-download.hooks.ts:29`, `hooks.ts:84,177`, `preview.hooks.ts:163,201` | Not a bug | Retry counters restart checks and downloads. Origin and view changes invalidate bindings. The failure formatter captures no state. Repair refresh intentionally rereads status. |
| apps `hooks.ts:57`, shipping `hooks.ts:105`, terminal `hooks.ts:41,182,188` | Not a bug | Route and retry changes request fresh data. Terminal identity owns cleanup, action wrappers use the listed operations and stable setters, and expanded output triggers scrolling. |
| Phone QA fixture, mobile `hooks.ts:68–88,98–108,143–144`, web `hooks.ts:98` | Needs a real run | Preference writes track the saved fields. Playback resets on session changes and retries use the attempt counter. Native playback, interruption and audible results were not tested. |
