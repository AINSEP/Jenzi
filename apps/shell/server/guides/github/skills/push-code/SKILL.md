---
name: push-code
description: Plan and confirm a private backup of all saved app faces to GitHub.
---

# Push app source

1. The owner saves `GITHUB_TOKEN` in Secrets and selects a private destination repository. Use `shipping.connections` and `shipping.verify` with provider ID `github` to check the connection. If setup is missing, use `shipping.connect`. Never ask for the token in chat.
2. Call `shipping.push_plan` from the app chat. Summarize the repository, default branch, managed folder, revision, size and file count. A source backup includes shared code and the app's saved web and mobile faces. The downloadable ZIP is web-only. Explain any replacement of a managed folder or initialization of an empty repository.
3. For the requested push call `shipping.push` with only the returned `planId` in the same window. Wait for the owner's approval card. Stop on denial. If the source, destination, credentials or remote tip changed, review a fresh plan.
4. Report a commit only when the result confirms the push. Give the commit URL. After an uncertain response check the branch before retrying. Never force a push, write credentials, or publish a public site as part of a backup.
