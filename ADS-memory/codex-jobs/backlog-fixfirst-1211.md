# Codex job: backlog-1210 fix-first batch, 2026-12-11

Branch: `jenzi/backlog-1210`. Push only there. No PR. Read `ADS-memory/codex-jobs/RULES-every-job.md`.
For every bug: write the failing test first, then the fix, then see it pass. Each fix commit gets one `Root: …` line (5 Whys: symptom down to a structural root, never "the model erred").

1. **Merge `origin/jenzi/sqlite-trace-1211` into this branch.** That branch holds the SQLite trace wiring, the 0.7.16 pins, the workspace YAML exemption parser, and the "each shard wrote traces" check. Resolve conflicts in favour of this branch's later product changes; e3c50d6 changed the preview package refusal. Keep the trace upload and the shard check working.
2. **Verify verdict, item 1** (report: commit c7adc22 on `jenzi/verify-wmb-1211`). The teardowns of phone-qr, linked-demo, linked-preview-browser and linked-legacy-layout fail with EACCES unlinking CHANGELOG.md inside the read-only `agent/guidance/ws/jenzi-guidance` package. Use the existing unseal helper before the recursive rm. Also make sure the browser test closes Chromium even when cleanup throws.
3. **Verify verdict, item 2.**
   - The /apps grid labels (`features/apps/src/react/index.tsx:90`, appPlatforms) must match the sidebar's appKindLabels.
   - The "Expo download needed" card (`apps/shell/server/api.ts:225`) should say the download is needed only for Phone when Web already works.
   - Give the running Web preview more room below the card; today only 199 px of the Web face is visible.
4. **CI failures already on this branch** (run 48915498046 on the trace branch shows the same ones):
   - "member sees only their app's published records" and "publish one record from the right app": AssertionError "generated app has no data endpoint".
   - "publishes the approved static revision and reports only verified live".
   - "Design adds an editable sample board with twelve rendered mobile screens in three directions".
   For each, find whether the product or the test is wrong, and fix the right one.
5. Desktop compatibility (verdict item 3) can't be checked in the cloud; leave it. Don't touch the real-AI eval work on `jenzi/real-ai-evals-1211`.

Done when CI on this branch is green, or every remaining red test has a written reason in the commit that the owner can act on.
