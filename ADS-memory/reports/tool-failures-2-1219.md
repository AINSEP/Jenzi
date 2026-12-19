# Phone QR and code-check failures

The [chat-history counts](chat-history-tool-counts-1219.md) identified 14 errors in 40 phone QR calls and 19 in 76 code-check calls. They contain no individual tool errors. The cases below were identified from the fresh-app tool paths. The historical errors remain unclassified.

## workspace.phone_qr

Done in `3a6240b`. The assistant gets an owner action when Expo SDK setup is required. A web-only app still refuses a phone QR request and points the assistant to Web Preview. The registered tool now includes a schema-valid start example.

1. Why could an assistant fail to help after trying to start a phone QR? The Expo case returned only `sdk-required`; the React web case said only that the app did not use Expo.
2. Why were the replies different? The handler treats mobile-face eligibility and SDK installation as separate checks.
3. Why was the Expo reply insufficient? Installing the shared SDK requires owner approval through Phone preview, and the reply omitted that action.
4. Why was the React reply insufficient? The catalog invited a call for “this app” without stating that it needs a mobile face, and the refusal omitted the web preview route.
5. Why did those omissions reach the assistant? Jenzi owns the face and SDK checks and supplies their model-facing responses in the delegated handler.

Root and layer: Jenzi's phone QR tool omitted the owner recovery step and the web preview alternative. The regression calls the registered start action for fresh Expo and React apps through the assistant's tool bridge. Before the fix the Expo reply had no message and the web refusal had no preview guidance.

## workspace.check_code

Done in `ca590f7`. A fresh empty Expo or React app is told to save source first. Existing saved apps that lack the managed checker still receive the Add code checks instruction. A negative check on invalid code remains an expected outcome.

1. Why did a check on a fresh app tell the assistant to request Add code checks? The source snapshot lacked the managed checker.
2. Why did the checker classify that as missing setup? It tested for the checker before distinguishing an empty workspace.
3. Why was the checker absent? The Expo and React creation paths intentionally leave planning workspaces empty.
4. Why was the suggested owner action inappropriate? Add code checks requires an app manifest. The first ordinary source save writes the manifest and provisions the checker.
5. Why did the failure reach both assistant app types? The delegated tool uses Jenzi's shared check entry point, which treated an empty workspace and a saved app without checks as the same state.

Root and layer: Jenzi's code checker classified an expected empty-workspace state as a missing installation. The regression passes the registered empty object through the assistant tool bridge on fresh Expo and React apps, checks the reported revision and guidance, and verifies that checking leaves source unchanged. Before the fix the reply said “Choose Add code checks in the workspace first.”

## Verification

- Tests in the two changed E2E files increased from 8 to 10. Phone coverage increased from 4 to 5, including both transport cases. Code-check coverage increased from 4 to 5.
- `tsrs -p tsconfig.json --noEmit` passed in `apps/shell`. Scoped `oxlint` passed on all four changed shell source and E2E files.
- Both regressions were written before product edits. The prior behavior was established by source inspection. No red CI run was captured because the PR stayed draft through implementation and local tests were prohibited. Green verification is tracked on [PR #28](https://github.com/AINSEP/Jenzi/pull/28).
- The published Jini packages were available through the frozen lockfile. Both failures are in Jenzi's tool and scaffold behavior. No Jini gap was identified.

The first run on the report commit [skipped every job](https://github.com/AINSEP/Jenzi/actions/runs/50522361868). This report update was pushed after GitHub confirmed that the PR was ready for review, to trigger a fresh run.
