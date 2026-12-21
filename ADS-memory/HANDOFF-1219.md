# Handoff, jenzi-82, 12-19 ~14:30. This records the December 19 handoff. For current open work, use the private lessons tracker (JPL); see CLAUDE.local.md.
- Codex jobs. All are gpt-6.2-sol high; logs are in scratchpad/cloud/<name>.log.
  - T1 (6b26fb41): historical backlog cleanup on jenzi/cloud-tasks-cleanup-1219. Opens a PR into the eval branch.
  - FS (6b26fc04): full suite plus fixes. Branch jenzi/cloud-full-suite-1219; PR into the bump branch.
  - CV (6b26fc05): coverage plus tests. Branch jenzi/cloud-coverage-1219; PR into the bump branch.
- PRs.
  - #32 (bump 0.7.31) is red on the Jini IconButton type. Jini publishes the fix in 0.7.32.
  - #34 is merged into the bump branch. That was a mistake: its CI had been cancelled, not passed. #32 reruns everything.
  - #35 and #36 are swap PRs whose CI was cancelled. Rerun them after the 0.7.32 ping, and merge only when every non-skipped check is SUCCESS.
- When jini-98 pings that 0.7.32 is on npm:
  - launch ADS-memory/codex-jobs/jini-bump-0732-1219.md (it is on branch jenzi/cloud-briefs-1219) on #32;
  - rerun the CI for #35 and #36.
- Blocked on Jini 0.7.33: C1, A4, A7, A2, B1, B4. Don't build these in Jenzi.
- After the swaps merge: start the AI tests (owner OK via jini-98 at 13:50). Send jini-98 one line as each job starts and finishes.
- Watcher: scratchpad/watch/watch.sh. Run it in the background and re-arm it after each wake.
- Owner 12-19: use Codex for everything (memory codex-for-everything-1219).

## Update 12-19 ~14:10 (owner via jini-98 + owner direct)
- Full-suite and coverage jobs CANCELLED (all four threads stopped in the web UI). Draft PRs #38/#39: do not merge.
- New order: finish swaps + bump (#32, #35, #36, #37; 0.7.32 on ping) and merge. Only then run full suite + coverage, NUMBERS ONLY (no fixes, no new tests), then AI tests. Fixing comes after the merge.

## Phases (owner via jini-98, ~14:20; credits reset, go hard, no waste)
1. Finish the switch to Jini and merge it: #35, #36, #32 (0.7.32 bump, Codex thread 6b26ff9c), #37. Then tell jini-98 "phase 1 done".
2. Full suite + coverage in Codex Cloud, numbers only.
3. Fix the bugs.
4. jini-98 republishes @jini-ai; then bump.
5. AI tests.

## ~14:40 state
- Phase 1 done: #32 #35 #36 #37 merged (admin), #26 eval->main merged bae6818f. #38/#39 closed.
- VF (Sol, thread 6b2702ef, PR #40 -> main): verify numbers then Jenzi-side fixes. Jini-missing reds = report, not copy. 6 Jini-blocked swaps wait for jini-98 publish ping.
- Savant audit (Astra one-off, owner OK; thread 6b270576): #4 + #8 -> ADS-memory/reports/savant-audit/jenzi.md, draft PR. When it lands: launch Sol fix jobs listed in its "Sol fix jobs" section.
- ~23:00: org CI jam (77 queued across AINSEP). Evals fix stack (#42 admission, #46 lease, #50 lifetime, #51 evidence, then drain/receipts/phone-wait/picker/suite/cli) kept DRAFT, queued runs cancelled; only the top (fix/savant-cli-1219) goes ready, then merge it -> whole stack lands. Scan every stack PR diff for banned moves first.
- ~00:10 12-20 state: Savant audit #41 (draft, docs). Fix PRs: #43 memory, #44 view-guard, #45 runtime (re-fixed npm ENOENT), #47 access+notices, #48 shell, #49 backend, #57 evals stack top (#42,#46,#50-#56 held draft; lease location host-owned commit via thread 6b270e7e). All scanned: no banned moves.
- Most reds on fix PRs are main-wide (0.7.23 pin expectation, store-publishing TS2345 approval.ts, startup-timing --version event) — all fixed on #40 (VF thread 6b2702ef, last SHA 87cd1331). PLAN: merge #40 when green -> `gh pr update-branch` each fix PR -> merge as green -> #57 last-ish. Then AI tests (Sonnet 5.5 medium, one at a time).
- Owner rules today: minimum tests only in new briefs; Codex cloud CLI can't set high effort (asked owner: medium CLI vs web high — unanswered). Watcher: scratchpad/watch/watch-ready.sh (ignores drafts).
- 12-20 ~03:30: merged #58 (eval→main), then #43 #45 #47 #48 #49 #57. Open: #44 (vitest fix 3b6827fc, re-testing), #59 (0.7.33 bump: C1/A2/A7-partial swapped; 4 JINI BUGs filed; re-testing), #60 ungate audit (owner order "never gate", thread 6b278009). PENDING: send the ungate thread my UNSURE decisions once its turn ends (REMOVE: plugin network/MCP hard-disable, guide non-read rejection, 100-item caps, disable-before-uninstall; KEEP the rest). Then the AI tests.
- 12-20: owner rule got stricter ("do not restrict anything unless I say"). The ungate follow-up to send is saved at scratchpad/ungate2.txt; send it to thread 6b278009 as soon as its turn ends. Memory: never-gate-1220.md.
- 12-20 OWNER (via jini-98): NO AI tests until the owner says so. Merging comes first. Do not start or queue AI-test jobs.
- 12-20 08:40: Jini cancelled all PR CI for the forced 0.7.34 publish. WAIT for its ping that 0.7.34 is on npm, then rerun #61 and #62 first, then #44 and #60, and bump Jenzi to 0.7.34 in the same pass (cheap: DeepSeek or inline, not Sol). #62 = dock log race fix; #61 = tool descriptions (I fixed the includeRevision:true wording at 644990c3).
- 12-20: Jini 0.7.35 will remove the MCP `admit`/CommandAdmission caller filtering completely (Jini job noadmit). When jini-98 pings that 0.7.35 is out, bump Jenzi and delete any leftover admit references.
- 12-20 11:48: Jini publish cancelled #63 run 50620920916 (head f2b219b8, has the startup-timing fix). Rerun it when the publish finishes. ui stays at 0.7.34 until the owner promotes ui 0.7.35 (staged, E409).
- 12-20: #60, #64 (ungate complete) and #63 (Jini 0.7.36, ui included) are merged. Open: #41 (docs draft). AI tests are on hold until the owner says.
