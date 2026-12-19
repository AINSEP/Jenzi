# Deletes: always ask, one card per batch, say the danger (owner 2026-12-19)
Read overnight-common-1218.md first. Banned test moves apply in full. tsrs + scoped oxlint only; tsc, eslint and tests run in CI. Open a DRAFT PR into jenzi/real-ai-evals-1211 and mark it ready when done.

Owner's words: "Always ask if you're going to delete files and batch the files. If you delete 5 files, I don't want 5 approval cards. Just batch them. And then always report if there's any danger."

Today: `workspace.delete_files` (apps/shell/server/project-tools.ts:147) already takes up to 48 paths behind one approval (e2e: apps/shell/e2e/workspace-delete-approval.test.mjs). Guidance (apps/shell/server/agent-guidance.ts:143) says to ask before you delete.
1. Failing test first, red then green:
   - When an AI turn deletes several files, the owner sees exactly one approval card listing every path. This holds for a turn that would have called delete once per file.
   - The card shows a danger line whenever a risk applies, and none when no risk applies. Risks: the files can't be brought back by undo or Trash; config, package or lock files; files the AI didn't create this turn; paths outside the current app; more than 10 files.
2. Product: the guidance and the tool description tell the AI to gather every path into ONE delete_files call. Native-tool deletes (rm in a shell) must go through the same single card; check how native tools are confirmed today and reuse that, without inventing a new layer. Work out the danger on the server from facts (undo/trash state, file kinds, who created the file, the app root), never from the model's words. The card and the tool result both carry the danger text, so the AI reports it to the owner.
3. Reuse Jini first: check Jini/CAPABILITIES.md and @jini-ai packages for a confirmation or batch-approval primitive before writing one. Any gap goes into the report as a one-line Jini spec.
4. Write a report in ADS-memory/reports/delete-batch-danger-1219.md: what changed, test counts before and after, and any Jini gaps.
