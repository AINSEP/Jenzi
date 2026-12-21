# Codex job (GPT-6.2 Sol, read-only review): what stops Jenzi from making an app end to end? (2026-12-11)

The owner wants this answered: "Can a user ask Jenzi's chat for an app and get a working one, all the way through?" Today the answer is "not fully". Find every gap and order the work. This is design and review only. Don't change code, don't commit, don't touch git and don't run tests, servers, builds or installs. Write one report: `ADS-memory/reports/plans/full-app-gap-audit.md`, under about 600 lines, in plain English, with file:line evidence for every claim.

## The journey to check
Walk each step in the code (apps/shell, features/*, the bundled how-jenzi-works guide, the evals under `evals/`) and mark it **works** (with evidence: a test, or eval run that passed), **partly** or **missing**:
1. From the home (lobby) chat: "make me a web app / a phone app / both" creates the app **and fills it in the same turn**. Codex just landed 58d1865 for this, so check that it's complete for web, phone (Expo) and both.
2. The app uses the planned folder layout (core/ mobile/ web/, slice 2b of the approved backlog), not the old `src/`.
3. Web preview shows it. Phone preview gives an Expo QR that opens on a real phone, after a bundle check.
4. Follow-up edits in the app chat work (passed live today: edit/title-and-colour).
5. Errors: the preview error shows **Fix it**, and the fix works. 0f6e198 fixes picker-then-repair, so check the rest of repair.
6. Add a second face to an existing app ("+ Add web" / "+ Add phone", TASKS slice 3).
7. The app's own data/backend, sign-in and secrets, as far as Jenzi offers them today.
8. Ship: web publish, and phone dev build / test build / store (TASKS slice 5 and the Expo page).
9. The agent stays inside the app's folder and Jenzi's tools. The first live run showed it using Bash to scan ~/Downloads, /tmp and other apps' processes when tools were missing. Is there anything left that would push it there?

## Inputs
- Live eval results 2026-12-11 (Codex, headed): passed chat-only, edit, picker, guidance; failed web-react, phone-expo and both/new-app (lobby had no workspace tools), repair (engine changed after picker), and phone browser shutdown. The fixes are in commits b20429f..b0f3495 on this branch. The brief they came from is `ADS-memory/codex-jobs/real-ai-fixes-1211.md`.
- The Coordinator’s approved backlog, `evals/README.md`, and `evals/scenarios/*.json`.
- Jini's capabilities: `/Users/la/Programming/Jini/CAPABILITIES.md`. Check whether Jini already provides something before proposing to build it.
- App modules design (payments, notifications etc., not built): `ADS-memory/reports/plans/app-modules-design.md`. Mention it only where a step needs it.

## Output
1. A table of steps 1-9 with status and evidence.
2. For each gap: what breaks for the user, the root cause and layer (Jenzi app, Jini or template), and the smallest fix.
3. The **eval scenarios that are missing**, so that a green run would prove "makes an app fully": name, prompt and checks, in the same JSON shape as `evals/scenarios/*.json`. Describe them only; don't create the files.
4. An ordered build list: the fewest steps to "a user can make, preview, fix and share a web app and a phone app", then everything else.
5. Anything in the newest commits (b20429f..b0f3495) that looks wrong or incomplete.

Cloud jobs can't reach JPL. Put findings in the PR body for the Coordinator to log in the private lessons tracker (JPL).
