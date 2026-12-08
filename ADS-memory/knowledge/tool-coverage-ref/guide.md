# Tool behavior coverage gate

Use the running test app, not a source regex, as the inventory of tools.
Enumerate the unpaginated catalog in a fresh, isolated fixture with default
bundled add-ons loaded. Include server tools, plugin tools and callable
skill loaders. Record disabled/unavailable rows separately. Listing tools
must not invoke a handler, reach a real vendor or read owner credentials.

1. Copy `development/e2e/tool-coverage/gate.mjs`.
2. Project your live catalog as `[{name, available}]`. Supply the set of tool
   IDs whose passing tests checked a concrete result or durable receipt.
   Discovering or mentioning a tool is not evidence of its behavior.
3. Join the catalog and evidence in CI after the test jobs. Fail on an
   uncovered executable tool unless its exact ID is in the bootstrap
   allowlist. Apply the same check to push and pull-request builds.
4. Store one todo reference per exception. Compare IDs with the previous
   default-branch/PR-base allowlist. Reject additions and require stale or
   newly covered exceptions to be removed with the change.
5. Supply Studio action and playbook capability requirements as named
   claims with candidate tool IDs. Print missing matches separately.
   A match does not prove vendor readiness or UI parity.

OM exports `tool-catalog.json` in case 60 and per-case
`covered-tools.json` only after passing scripted behavior assertions.
`development/e2e/tool-coverage/report.mjs` combines web and desktop
evidence, observed Studio action bindings, authored mappings, and the
Playbook’s named tool claims.
See `.github/workflows/e2e.yml` and the resulting `tool-coverage` artifact.
