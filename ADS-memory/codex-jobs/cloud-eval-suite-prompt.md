# Run the Jenzi eval suite in Codex Cloud

Use the owner's ChatGPT profile and the existing Jenzi Codex Cloud environment.
From the Jenzi checkout, start with:

```sh
git fetch origin jenzi/real-ai-evals-1211 && git checkout -B eval-run FETCH_HEAD
```

Create the report branch with `git switch -c "eval/run-$(date -u +%F)"`.
Use the installed Node 24, pinned pnpm and Chromium from the environment setup.
Run the Linux headless suite with the external driver enabled:

```sh
PLAYWRIGHT_BROWSERS_PATH=/workspace/.jenzi-playwright JINI_EXTERNAL_DRIVER=1 \
  node evals/run.mjs --suite evals/scenarios/one-session.json --headless
```

Keep the suite process alive while you use the installed `jini-driver` CLI
to pull each turn and reply with text or Jenzi tool calls. Use the CLI help and
the live runner's loopback address and freshly generated per-run token. Keep
the token private. Use Jenzi's normal tool and approval path. Answer all turns
in the same suite process. Use no API key, CI secret or Mac. If Jenzi reports
`external-driver runtime not installed`, record the blocker and stop the live
run. The plan can still be recorded with the same command plus `--dry-run`.

After the process exits, copy only the case IDs, statuses, durations, turn
counts and any setup blocker to a Markdown report under `ADS-memory/reports/`.
Keep raw prompts, traces, tokens and other private artifacts under the ignored
artifacts directory. Commit the Markdown report, push the `eval/run-<date>`
branch to origin and return the report commit and branch. Do not edit app code.
