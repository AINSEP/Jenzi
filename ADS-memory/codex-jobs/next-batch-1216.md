# Next Codex batch (collecting; owner 12-16: send only after the iPhone cloud run works)

Follow RULES-every-job.md. No local tsc, typecheck or recursive builds; use tsrs + scoped oxlint only, full checks in CI.

## 1. Independent check: unnecessary restrictions Jenzi adds on top of Expo, npm, Vite and Vue
An Opus agent removed Jenzi's home-made gatekeepers on 12-16 (commits a46860f..22a4793 and after on
jenzi/real-ai-evals-1211; audit list in ADS-memory/bugs-open-1215.md "Gatekeeper audit"). Do not trust that list.
Search the whole Jenzi codebase yourself, including code written by Codex, Savant, Claude and other agents, for
any rule that refuses, filters, pins, overwrites, caps or allowlists what an app may do. Examples: import or
package allowlists, fixed version pins, path regexes, file or size caps, scaffold files that overwrite the app's
own, platform-only branches, hard-coded engine or model lists, timeouts that kill working turns.
For each one, report: file:line, what it blocks, who decides instead (Expo, Metro, npm, Vite, Vue, the OS), and
KEEP or REMOVE. Keep only real safety rules: secrets and credentials, login and local access, approval before
publishing, sending, spending or deleting, and sandbox boundaries. For each REMOVE, write a failing test showing
the false block, remove the rule, and show the test pass. Rules that live in Jini go to the Jini inbox, not a Jenzi workaround.

## 2. App version history keeps only the current version
See ADS-memory/TASKS.md (12-15, for Codex).

## 3. One approval card for many packages, shown inside the chat
Owner 12-16: adding Kuinetic to Stillwave raised five approval popups in a row, one per peer package, each over the whole window.
- Why one per package: `workspace.add_package` takes one package (apps/shell/server/project-tools.ts:132), so the AI calls it once per package and each call mints its own card.
- Why a popup: `ToolConfirmationCard` (features/chat/src/react/tool-confirmation.tsx) is a modal `<dialog>` over the window, not a card in the chat transcript.
- Fix: let add_package take a list of packages and show ONE card with a checkbox per package (all checked), Approve and Deny, and an "Something else" choice that sends the owner's typed note back to the AI. Reuse Jini, do not hand-roll: `@jini-ai/mcp/tools/ask-choice` (multiSelect + actions, bound answer tickets) and `@jini-ai/chat` core/ag-ui/approval-cards (inline approval cards). Install only the checked packages in one npm run.
- Show the card inline in the chat where the AI asked, not as a modal. Apply the same inline card to the other approvals (delete files, terminal, Expo build) unless a reason to keep the modal is written down.
- Failing test first: an AI turn that needs three packages raises exactly one card; unchecking one installs the other two.
