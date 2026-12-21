# Handoff: Claude Coordinator (session cf7bdc7f) → Codex · 2026-12-11 ~22:00 PT

The owner is moving Jenzi coordination to Codex. You can run Gemini (agy) and Subquadratic Savant from there. Read this handoff, then check current work in the private lessons tracker (JPL); see CLAUDE.local.md.

## Transcripts (readable, owner + Claude text only, tool output dropped)
- This session: `ADS-memory/.local-artifacts/transcripts/claude-cf7bdc7f-71b5-40d9-b715-aa074ed7cac4.md`
- Previous session (12-11 day): `ADS-memory/.local-artifacts/transcripts/claude-2ff08d35-7d8d-49ff-8080-0b35ec449bad.md`
- Raw JSONL (full tool calls): `~/.claude/projects/-Users-la-Programming-Jenzi/<id>.jsonl`. The local-artifacts folder is gitignored, so don't commit the transcripts.

## Where things are
- Branch `jenzi/real-ai-evals-1211` in the main checkout (no worktrees, no PRs). Remote head is `39ea4f0`. Local is ahead by `ceaec8c` (TASKS: owner OK'd the pages.dev defaults), which I held back so a push wouldn't cancel CI. Push it after CI finishes.
- `jenzi/backlog-1210` is the other live branch. Both still need merging into `main` (later, owner-visible step).

## In flight right now
- **UPDATE:** CI run 48938562336 on `39ea4f0` finished, and only the 9 known failures remain. The Trash and plugin-iframe tests now pass, so this counts as green for us. Inflight `evals-ci` is closed and the local commits are pushed. Next: item 2 below (real-AI reruns). I deleted Claude's heartbeat cron, so you own the follow-through now.
1. **CI on `39ea4f0`**: tracked as inflight `evals-ci`. It carries two Savant fixes:
   - `01410eb`: Trash leaves the preview open. `workspace.preview` did an extra `readSource` that throws for a Trashed app; now best-effort.
   - `39ea4f0`: plugin surfaces blocked by local-access. Static `/api/plugin-assets/` GETs from Origin `null` (sandboxed frame) are now admitted, and Jini's ACAO is kept.
   - Expect **9 pre-existing failures** that also failed on `f8d7de0`: 4 AINSEP tests, the Design sample board, approved exact package in React Preview, member-records ×2, and pages "publishes the approved static revision" (`shipping.publish_plan` not available yet). Baseline list: rerun log of run 48932462233. "downloads the selected app revision" is flaky (passed then failed on the same commit).
   - Green for us means: no failures beyond those 9.
2. **After CI**: ask the Jini steward (current address `uds:/Users/la/.claude/harness-tmp/cc-socks/69590.sock`, owner-confirmed; 60693 and 29747 stood down) for a real-AI slot. Then rerun these, one file at a time, load < 40, headed, Codex shim on PATH:
   - `web-react`, `phone-expo`, `both`, `repair`
   - the new `create-and-edit.json` and `repair-faces.json`

   Command: `node evals/run.mjs --scenario evals/scenarios/<x>.json --engine codex`. Shim: `/Users/la/.claude/harness-tmp/claude-501/s/823052787245/scratchpad/codex-shim/codex`, needed until Jini 0.7.17 is on npm. The owner already said yes to local real-AI tests ("only ai tests, not regular tests"). AI under test is Sonnet 5.5 medium per owner rule.
3. **Codex Cloud task** https://chatgpt.com/local/6b1cafb8-8fa0-83e9-a30a-d8dceff33188 is idle. Bugs 0–3 and gap-audit steps 1–2 are done. Use the composer lock for that web page: the private `codex-composer-lock` helper (see CLAUDE.local.md), with `acquire jenzi --owner-pid auto --wait 600` … `release jenzi`.
4. Heartbeat cron (Claude-side) and inflight ledger: run `inflight list` from the private Coordinator tools (see CLAUDE.local.md). Close the entries you take over (`inflight done <id>`).

## Owner decisions this session
- **App modules:** one package `@jini-ai/rn-app-modules`, subpaths plus swappable providers. `/ai` was added (in-app agent: live voice, images, video, docs; e.g. an interview coach). Design: `ADS-memory/reports/plans/app-modules-design.md` (§11 = /ai). **Not built.** Build order: notifications → payments → accounts/uploads → AI. The package lives in Jini, so coordinate with jini-5e.
  - **Open question I just asked the owner (no answer yet):** may Savant plan the notifications step now, using a fresh Jenzi sample app as pilot (GDate is paused)?
- **Store publishing:** two separate plugins, `google-play-publishing` and `apple-app-store-publishing`. Design: `reports/plans/app-store-plugins-design.md`. Step 1 (fake stores) is ON.
- **Web publishing to Cloudflare pages.dev:** ON. Owner OK'd the v1 defaults:
  - owner's own Cloudflare account
  - automatic name shown on the card
  - no take-offline yet
  - linked Both waits for a hosted backend
- **Phone builds:** Expo cloud (EAS) first, Mac only as fallback.
- **Desktop face:** low-priority TODO.
- **Savant first until Sun 2026-12-13 night** (free credits): Savant plans and builds, Codex judges. After that, back to Codex builds.

## Plans ready to build (Savant rev 2, after Codex judgment)
- `reports/plans/pages-dev-publish-plan.md`: slices C1–C6. Reuse Jini's existing `@jini-ai/agent-plugins/cloudflare/targets/cloudflare-pages.mjs` (in pinned 0.7.16). Provider writes stay off until approval, status and live-proof all work. **Jini request J1:** an expected-absence/ownership guard at `ensureProject` before real writes.
- `reports/plans/store-plugins-step1-plan.md`: slices C1–C8, fixture-only. **Jini request J1:** a per-version/digest selector for installed plugins.
- Judgment of rev 1: `reports/plans/savant-plans-judgment.md`. Rev 2 has not been re-judged; do a quick re-judge before building.
- Gap audit: `reports/plans/full-app-gap-audit.md`. Build order: 1 create, 2 preview/edit/repair (both done), 3 static web publish, 4 Android test build, 5 growth/native release, 6 data-backed apps.

## How to run the helpers
- **Savant read-only (plans/audits):** the private Coordinator helper (see CLAUDE.local.md), `subq-audit --code-only --timeout 60 --question-file Q --out OUT --exclude 'ADS-memory/sessions/*' --exclude 'ADS-memory/.local-artifacts/*' --exclude 'AI-Dev-Shop/*' . /Users/la/Programming/Jini/CAPABILITIES.md [extra Jini source dirs]`
  - Always `--dry-run` first.
  - The Jenzi pack is about 1.3M tokens, and jobs take 5–15 minutes.
  - One job at a time machine-wide; the tool takes the lock.
  - Docs: the private `subq.md` guide (see CLAUDE.local.md).
- **Savant that edits code (worked well tonight, 2 correct root causes in ~15 minutes):**
  1. Make a scratch `git clone --local` of the repo and write the context into files there (failure log, diff).
  2. Run `OPENCODE_CONFIG_CONTENT='{"permission":{"edit":"allow","bash":"deny","webfetch":"deny"}}' perl -e 'alarm shift; exec @ARGV' 2400 opencode run -m subq/subq-savant-1.4 --format json "$(cat task.md)"` in the clone, holding the `tools/.subq-lock` mkdir lock (see subq.md item 14).
  3. Review its diff and `SAVANT-FIX-NOTES.md`.
  4. Carry the patch over with `git apply`, then commit with a `Root:` line.
  - Ask for 5 Whys plus Root/Layer in its notes.
- **Gemini 4 Neon second opinion (read-only):** `agy --model "Gemini 4 Neon (High)" --mode plan --print-timeout 600s -p "<evidence and options, not your conclusion>"` from repo root. Record the verdict in the decision doc or commit.
- **Privacy:** only Jenzi and Jini code goes to Savant. Never OM. Never GDate secrets: api-keys.ts, .env*, *.jks, eas.json, android_playstore.json, google-services, keystore folders, supabase/config constants, Payments.square.ts, notificationStore.ts. Never quote keys.

## Rules the owner cares about
- Talk to the owner only for decisions, blockers, mistakes, or answers. Keep it short and plain, with one question at most. Don't narrate agents.
- No regular tests, builds or installs on the Mac; CI only. The exception is real-AI tests (one file, load < 40, Jini slot).
- Bug fixes: a failing test first, then the fix, then a `Root: … Layer: …` line from an evidence-backed 5 Whys. Cross-app or Jini bugs go in the private lessons tracker (JPL); see CLAUDE.local.md (check Jini didn't already fix it first).
- Reuse Jini before writing (`/Users/la/Programming/Jini/CAPABILITIES.md`). Reuse the Tovu look; no home-made UI or home-made security layers.
- Never `git checkout` to revert a shared file; strip changes instead. Keep JPL to-do status current.
- Don't push while a CI run you're waiting on is in progress: each push cancels the branch's previous run.
- Jini pins: core, protocol, agent-runtime, chat, agentic, provider-plugins, plugin-catalog, daemon and agent-plugins at 0.7.16; the other @jini-ai packages at 0.7.12.

## Late addition: the Jini steward objects to the rn-app-modules package (2026-12-11 night)
jini-5e (Jini steward) objects to a new `@jini-ai/rn-app-modules` package in Jini. The request came from session jenzi-23, which has since exited. Its points:
1. Jini's standing rule is that app features ship as agent plugins (hosts integrate through their own reverse-DNS client-extension key), not as new @jini-ai packages. A notifications inbox and preferences screen is an app feature, so it belongs in Jenzi or in an agent plugin.
2. The first npm publish of any NEW @jini-ai package needs the owner's yes in their own words.
3. Reuse `Jini/packages/ui/src/features/notifications/` (web: completion sounds, browser notifications, settings state). Jini has no React Native or inbox code, and there is no `feat/rn-app-modules*` branch yet.

**This conflicts with the owner's 12-11 decision** ("one package @jini-ai/rn-app-modules"). I've asked the owner to choose. Until the owner answers in their own words, don't open or merge anything against Jini main for this. If the owner keeps the Jini package, jini-5e will review the branch.

**RESOLVED (later the same night):** jini-5e reports the owner confirmed in its chat that `@jini-ai/rn-app-modules` is approved as one Jini package with subpaths, and has withdrawn its objection. Its design notes for the build (Gemini agrees):
1. Follow `@jini-ai/canvas`: `jini.entries`, `optionalPeerEntries`, `isolation.forbidden`. One subpath per module. No root barrel; "." is a tiny manifest at most. Modules never import each other (enforce in `isolation.forbidden`).
2. Split every module in two:
   - `./notifications/core`: runtime "universal" (state, reducers, ports, synthetic fixtures; react and react-native forbidden), unit-tested in Node.
   - `./notifications`: thin React Native views.
   - Add a `react-native` runtime value to Jini's `guard.ts` and `packages/README.md`; don't label RN code universal.
3. Keep it neutral: no Jenzi names or strings. The host injects push, storage, navigation and theme tokens through ports. Typed errors keep their own text and code.
4. react and react-native are optional peers per entry, with version ranges like canvas uses.
5. Early risk: Metro's handling of package "exports" subpaths. Add a Metro smoke test to CI, not just tsc.
6. The packed-tarball install CI job must pass.
7. Branch `feat/rn-app-modules-notifications` in Jini. Run CI with base set to the SHA of origin/main. Ping jini-5e for review before merging. The first npm publish still needs the owner's own yes. Jini main is red until jini-5e's fix lands.
- An inflight entry `notifications-savant` (Savant's first notifications implementation) was running when I left. It is not mine; whoever owns it should check it against these notes.

## Real-AI reruns, 22:21–22:59 (Claude cf7bdc7f, Jini slot 2, codex engine with the shim)
**Every case with a phone face failed. Every web-only case passed.**

| Result | Cases |
|---|---|
| PASS | react-todo, shared-rule, fix-syntax, web-runtime-after-picker-change, linked-web-compile-error, lobby-web-then-app-chat |
| FAIL | expo-notes, one-app-two-faces, phone-bundle-error, lobby-phone-then-app-chat, lobby-both-beyond-the-starter |

- Every failure has the same symptom: `locator.waitFor` times out after 180s waiting for `[data-checked-revision="<rev>"]`. The agent's turn finishes and saves a revision, but the phone preview never marks that revision as checked.
- The agent trace has 0 errors, so the stall comes after the turn, in the Expo/Metro preview check.
- Logs: `ADS-memory/.local-artifacts/notifications-takeover/evals-rerun-*.log`. Result folders: `ADS-memory/.local-artifacts/evals/2026-12-12T06-*`.
- `run.mjs` exits 0 even when a case fails. That is a small bug of its own; read the pass/fail lines instead.
- Next: write a failing test, find the root cause (5 Whys), then fix. Savant in a scratch clone suits this, since it's free until Sunday night. Suspects: the phone preview's check step, or the first-run download of the phone tools (the historical Jenzi backlog (current in JPL) warns that the first phone preview re-downloads them).
