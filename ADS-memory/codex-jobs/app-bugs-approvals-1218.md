# Codex job (gpt-6.3-astra): approval and permission bugs in Jenzi (12-18 night)

The owner ordered this through the Jini session jini-e6. Repo: /Users/la/Programming/Jenzi. Stay on the current branch `jenzi/real-ai-evals-1211`. No worktrees, no PRs, never force-push. A gpt-6.2-sol job just ran on this branch; run `git pull --ff-only` first if the remote is ahead, and don't touch its files except where these bugs need it.

## Hard rules
Same as ADS-memory/codex-jobs/app-bugs-1218.md "Hard rules", with these changes:
- Commit trailer: `Co-Authored-By: Codex gpt-6.3-astra <noreply@openai.com>`
- These are permission bugs: never widen who may approve, never weaken a gate, and never turn a real approval (spend, post, send, delete user data, download) into an automatic one. Only stop asking for free, local, harmless steps.

So, briefly: no tsc or typecheck or builds (tsrs and scoped oxlint only); no local tests at all, CI tests after the push; one commit per bug with a test that fails without the fix and a `Root: …` line; complexity at most 10; stage only your files; re-check each entry first, since some are stale.

## Rule from jini-e6 (12-18): fix only code Jenzi keeps
Before fixing an item, check whether its code is listed in ADS-memory/reports/jini-extraction-specs-1218.md (items 1-8 and "Jini gaps found during swaps") or in ADS-memory/reports/jini-capabilities-check-1218.md section 1 (swaps still to do, including row 7 api.ts router and row 10 chat runs), or in the Do NOT touch list. If so, don't fix it: write "retest after swap: <which spec or swap item>" in the report and go on. For example: turn-changes.ts, reverse-changes.ts, android-driver.ts, phone-usb.ts, preview-errors.mjs, design assets.ts image parsing, credentials.ts, the store-publishing approval, the apps trash registry, local-access.ts and workspace-approvals.ts. For #35: if the hang is in the chat-runs code that the row-10 swap replaces, mark it "retest after swap" too.

## Source
Use the Coordinator’s checklist for the browser approval panel, package approval card and free local work (items 22, 23 and 31). Cloud jobs can't reach JPL. Put findings in the PR body for the Coordinator to log in the private lessons tracker (JPL).

## Do, in this order
1. **#22(a)** When a browser tab approves and only the desktop window may approve, the assistant must be told "approval must come from the Jenzi desktop window", never "denied" (project-tools.ts:711, local-access.ts:112). The card should say so before anyone clicks. Do NOT decide #22(b) (whether the browser may approve): the owner decides that. Don't edit local-access.ts beyond the message text; it's waiting for Jini PR #159. If the fix needs more than the text, stop and report.
2. **#23** The assistant asks for package approval in plain text instead of calling the tool. Fix the guidance (apps/shell/server/agent-guidance.ts:142 ownerApprovalInstruction): a tool that shows its own approval card (add/update/remove_package, shipping push/publish) is the question, so call it directly. Test: an AI-task test where the user asks for two packages and the run ends with one pending card listing both (CI runs it).
3. **#31** The assistant asks permission for free, local steps (start the phone preview, delete its own duplicate generated files). The owner's rule: cards only for spend, post, send, delete user data and downloads. Fix the guidance wording. Keep every real gate in code.

## Report
Give the Coordinator a PR-body summary of what was fixed with its SHA, what was already resolved with evidence, and what remains blocked with the reason. Include tsrs and oxlint results. The Coordinator records the findings in the PR body and JPL.
