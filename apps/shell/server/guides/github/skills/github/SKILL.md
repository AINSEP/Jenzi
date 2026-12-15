---
name: github
description: Choose between a private GitHub backup and a public GitHub Pages release.
---

# GitHub in Jenzi

Work in the chosen app's chat. If the owner says only “put it on GitHub”, clarify who should see the result before requesting a write.

- For a private source backup, read the `push-code` skill.
- For a public website, read the `github-pages` skill.

Read the chosen skill with `agent_plugin_github`. Each action needs a separate plan and owner approval. Use Jenzi's tools only. The owner manages credentials in Secrets. Never request, display or copy a token into chat, code or tool arguments.
