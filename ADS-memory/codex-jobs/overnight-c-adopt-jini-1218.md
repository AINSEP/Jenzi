# Overnight job C (12-18): adopt published Jini features
Rules: ADS-memory/codex-jobs/overnight-common-1218.md. Report: ADS-memory/reports/overnight-c-1218-report.md.
For each item, check npm (`npm view @jini-ai/<pkg> version` and the installed package's exports and CHANGELOG) to see whether it's published. If it's published, adopt it and delete Jenzi's own copy in the same commit. If not, write "not published" and go on. Bump a @jini-ai dependency only if the export is missing from the installed version and exists in a newer published one; then refresh the lockfile with `pnpm install --lockfile-only` and say so.
1. Typed error text with ids.
2. Tool-catalog cache.
3. Trace parentTrace.
4. @jini-ai/ui browser tracing.
5. Plugin-skill alwaysLoaded.
6. Replayed agent plugins: if a published @jini-ai/agent-plugins release retires the replay workaround, identify the pin and the release evidence. Cloud jobs can't reach JPL. Put findings in the PR body for the Coordinator to log in the private lessons tracker (JPL).
Use the published Jini releases to verify adoption candidates. Ask the Coordinator for any private queue details needed for the decision.
7. Models (owner 12-18): Jini's agent-runtime detects which runtimes and models are available, and Jenzi uses that list. Do NOT build a Jenzi-side free-model plan or picker. Find any Jenzi code that keeps its own model or runtime list or detection (rg "models|runtime" in apps/shell/server and the agent settings UI) and replace it with the agent-runtime detection exports. If agent-runtime lacks something Jenzi shows today, keep the current behaviour for it and write the exact gap in the report as a Jini gap.
