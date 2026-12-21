# Bug job (12-19): app version history keeps only the current version
Rules: ADS-memory/codex-jobs/overnight-common-1218.md. Report: ADS-memory/reports/bug-version-history-1219-report.md.

Reported symptom (12-15): Stillwave's history/manifests folder holds 1 file, so the owner has nothing older to restore. A subagent guessed that the Jini revision store prunes everything outside each short-lived open's in-memory history. That guess is unverified. Commit 25e32ab made engine edits record changes from then on.

1. Find where Jenzi records app versions: the history/manifests writer and the @jini-ai revision-store call sites. Read the installed @jini-ai package source in node_modules (its .d.ts and dist) to see its pruning rule.
2. Write a failing test first (iron rule): make N edits to one app across separate opens of the store, then assert that N manifests remain and an older one can be restored. Put it next to the existing history tests. CI runs it; do not run it locally.
3. Root cause, using the 5 Whys from symptom to structural root. Put the chain in the report and one `Root: …` line in the fix commit.
4. If the cause is in Jenzi (for example it opens a fresh store per edit with a small in-memory limit, or it deletes manifests), fix it in Jenzi. If the cause is inside @jini-ai, don't patch around it: keep the failing test marked `todo` with the Jini issue, and write the gap as one line ("@jini-ai/<pkg> <export>: <what it does> ; Jenzi needs <x>") under "Jini gaps" in the report.

Cloud jobs can't reach JPL. Put findings in the PR body for the Coordinator to log in the private lessons tracker (JPL).
