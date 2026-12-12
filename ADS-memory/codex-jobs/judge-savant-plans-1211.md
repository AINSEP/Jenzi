# Judge two Savant plans (2026-12-11)

You are the judge, not the builder. Do not change code. Do not run tests, builds, installs or real-AI scenarios.

Subquadratic Savant wrote two plans:
- `ADS-memory/reports/plans/pages-dev-publish-plan.md`: publish a React Web app (and linked Both) to Cloudflare Pages at `<name>.pages.dev`.
- `ADS-memory/reports/plans/store-plugins-step1-plan.md`: step 1 of the store-publishing plugins, proving the shared boundaries (store-state, cards, Secrets, denial tests) against fake Google Play, App Store Connect and EAS fixtures. The design it implements is `ADS-memory/reports/plans/app-store-plugins-design.md`.

Context: `ADS-memory/reports/plans/full-app-gap-audit.md` (§8 and build item 3), `ADS-memory/reports/plans/known-red-pages.md`, `/Users/la/Programming/Jini/CAPABILITIES.md`. Owner decisions: web publishing to pages.dev is ON; store step 1 with fake stores is ON; phone builds use Expo's cloud first and the Mac only as a fallback.

For each plan:
1. Check every file, symbol, line and Jini export it cites against the real code (`rg`, open the file). List each citation that is wrong or invented.
2. Check reuse: does it build anything Jini or Jenzi already has (see CAPABILITIES.md and the existing Ship slice, Secrets and approval cards)? Does it miss something that already exists?
3. Check the order: test first, each commit small and shippable, nothing depending on a later commit.
4. Check safety: the token never reaches the agent, logs or traces; the approval card is bound to the exact effect; "live" is reported only after verification.
5. Point out anything missing that would make the build fail or need redoing.
6. Owner questions: keep the ones only the owner can answer. Remove any the code already answers, and answer those yourself.

Write your verdict to `ADS-memory/reports/plans/savant-plans-judgment.md`. For each plan give APPROVE, APPROVE WITH CHANGES or REDO, then a numbered list of required changes (each with file:line evidence), then the cleaned owner questions in plain words. Keep it under 150 lines. Commit only that file, with the message `Judge Savant pages.dev and store step-1 plans`. Do not push.
