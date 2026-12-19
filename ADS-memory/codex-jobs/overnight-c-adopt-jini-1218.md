# Overnight job C (12-18): adopt published Jini features
Rules: ADS-memory/codex-jobs/overnight-common-1218.md. Report: ADS-memory/reports/overnight-c-1218-report.md.
For each item, check npm (`npm view @jini-ai/<pkg> version` and the installed package's exports and CHANGELOG) to see whether it's published. If it's published, adopt it and delete Jenzi's own copy in the same commit. If not, write "not published" and go on. Bump a @jini-ai dependency only if the export is missing from the installed version and exists in a newer published one; then refresh the lockfile with `pnpm install --lockfile-only` and say so.
1. Typed error text with ids.
2. Tool-catalog cache.
3. Trace parentTrace.
4. @jini-ai/ui browser tracing.
5. Plugin-skill alwaysLoaded.
6. Replayed agent plugins (the ignored-errors.md:40 pin in /Users/la/Programming/Jini/ADS-memory/shared-lessons/ignored-errors.md): if a newer @jini-ai/agent-plugins removes the need, drop Jenzi's pin. Don't edit the Jini file; write in the report what Jini can remove.
See ADS-memory/TASKS.md ("Adopt from Jini when jini-release-queue.md lists them published") and /Users/la/Programming/Jini/ADS-memory/jini-release-queue.md, if it exists, for detail.
7. Models (owner 12-18): Jini's agent-runtime detects which runtimes and models are available, and Jenzi uses that list. Do NOT build a Jenzi-side free-model plan or picker. Find any Jenzi code that keeps its own model or runtime list or detection (rg "models|runtime" in apps/shell/server and the agent settings UI) and replace it with the agent-runtime detection exports. If agent-runtime lacks something Jenzi shows today, keep the current behaviour for it and write the exact gap in the report as a Jini gap.
