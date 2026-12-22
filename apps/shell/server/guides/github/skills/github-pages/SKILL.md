---
name: github-pages
description: Review and publish a saved React web build on GitHub Pages.
---

# GitHub Pages

Use the selected app's chat. The owner saves `GITHUB_PAGES_TOKEN` in Secrets. Jenzi uses the app's own Pages token, then the all-apps Pages token. Only when neither is saved does it use `GITHUB_TOKEN` (the app's own, then the all-apps one). Never ask for either value. Use `shipping.connections` and `shipping.verify` with provider ID `github-pages`. For missing setup open `shipping.connect`.

Call `shipping.publish_plan` without a target. Check the repository, revision, branch tip and public URL with the owner. This publishes the saved web build publicly. Apps with local backends are excluded. Use `shipping.publish` with only the fresh `planId` and wait for the owner's separate approval. Stop if denied or stale.

Check `shipping.publish_status` without a target. Only `live=true` proves the public build is live. Report pending or failed verification honestly. Never send mobile code or private source to the website.
