# Codex job: make app creation and local preview/edit/repair reliable (gap audit steps 1–2, 2026-12-11)

Branch `jenzi/real-ai-evals-1211`, push there only, no PR. Start this after the current bug 0–3 batch is green in CI.
Source: `ADS-memory/reports/plans/full-app-gap-audit.md` (GPT-6.2 Sol, read-only). Read its sections "Journey", "Gaps 1–5", "Newest fixes reviewed" and "Build order" items 1–2. Verify each claim against the code before acting on it. For every bug: failing test first, then the fix, then a `Root:` line in the commit.

## Step 1: create from the lobby, reliably and in scope
- Fix the copied turn scope after `apps.create` and the cleanup when a native turn fails. The audit says a native CLI turn can leave the new app's change history (edit journal) unfinished after the files are saved.
- After create, give the model the right starter and platform guidance (React web, Expo phone, Both).
- Add scripted e2e proof for React, Expo and Both: create, write, build status and the actual landing in the right tab. Also cover edit history and the refusal path.

## Step 2: finish local preview, edit and repair
- Repair admission: use one engine/model snapshot from admission through launch, so a picker change in another window can't make Fix it use a stale model or get refused. Add a test for it.
- Eval runner teardown: close the page and phone lease first, then the shell, then scratch. Record cleanup errors (`evals/lib/run-suite.mjs`).
- Phone: check that the phone preview serves the current revision. Repair a saved native bundle failure through Fix it. Extend the real Fix it path to linked Web (Both apps).
- Add the missing eval scenarios `create-and-edit.json` and `repair-faces.json` from the audit's "Missing evals" section as real files under `evals/scenarios/`, with the selftest updated. Don't run them, since they're live and need the owner's Mac.

No public publishing or phone store or test builds in this job: those wait for owner decisions. When you're done, list the SHAs, the Roots and the CI run URL.
