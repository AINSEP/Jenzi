# Jenzi E2E sweep
HEAD `aae1d24` baseline is in progress. [Live counts and log names](../.local-artifacts/suite-sweep/results.tsv)
- AI Providers — CLI admission-check fixture gets `undefined` instead of a refusal after repo-local setup in `24790d2`. Candidate staged in scratch.
- AINSEP bridge — four cases hit `old.includes(from)`. The Codex roster call changed in `467c7da`. Candidate staged in scratch.
- App Backend — member visibility and publish-one-record both stop at `generated app has no data endpoint`. Too big. [Plan](plans/sweep-app-backend-members.md)
- Appearance modal — obsolete Agent chat locator after `2ee94a1`. Candidate staged in scratch.
- Browser intent — initial roster has 10 tools, not 11, after the Jini 0.7.8 update in `467c7da`. Candidate staged in scratch.
- Design controls — obsolete theme-toggle label after `467c7da`. Candidate staged in scratch.
- Design export — React iframe blocked by the repo-local fixture before the heading assertion. Opt-in candidate staged in scratch using `4367cd3`.
