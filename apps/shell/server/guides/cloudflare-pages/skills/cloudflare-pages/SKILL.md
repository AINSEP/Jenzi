---
name: cloudflare-pages
description: Review Cloudflare Pages destinations and explain the current deployment limit.
---

# Cloudflare Pages

The owner saves `CLOUDFLARE_API_TOKEN` in Secrets and chooses the account and project. Never request a token in chat or tool arguments. For missing setup use `shipping.connect`.

In the app chat call `shipping.publish_plan` with target `cloudflare-pages` for the saved React web build. Explain the public URL, revision and whether this would create or update a project. Real deployment is disabled pending ownership checks. On `writable=false` stop after review and explain the limitation. Never bypass this restriction.

Only an isolated writable fixture supports `shipping.publish` with that target and the returned `planId`. Wait for the owner approval card. Stop on denial. Check `shipping.publish_status` with the same target and returned request ID. Only `live=true` confirms the verified result. Keep uncertain deployments pending instead of retrying a write.
