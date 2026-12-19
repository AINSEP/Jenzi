# Follow-up to PR #32: bump agent-plugins 0.7.30 and cms 0.7.29
Read overnight-common-1218.md first. Banned test moves apply in full. Work ON THE EXISTING branch jenzi/cloud-jini-bump-0730-1219 (PR #32). Do not open a new PR.
These two were still processing on npm during the first run and are now published (each exact version returns 200). Set every @jini-ai/agent-plugins pin to 0.7.30 and every @jini-ai/cms pin to 0.7.29, run `pnpm install` (pnpm 9.0.0, lifecycle scripts disabled as before) and update both lockfiles. Fix the smallest breakage, or record a `JINI GAP:` if the cause is in Jini.
Then recheck swaps A3 (agent-guidance replay pin: keep it unless 0.7.30 ships the guide) and B6 (yauzl admission options) against agent-plugins 0.7.30. Adopt B6 only if exported and not in a file PRs #27–#31 change.
Keep vibecoding on 0.7.12 (legacy `prior` journal field; the gap is with Jini).
Update ADS-memory/reports/jini-bump-0730-1219.md and push once. PR #32 is already ready.
