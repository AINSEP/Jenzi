## PR fix/jenzi-gaps-A-1219
| Item | Status | Package | Export |
| --- | --- | --- | --- |
| A1 | Already fixed. Revision changes rebuild the next snapshot, and hosts can invalidate one scope or all scopes. | @jini-ai/registry/tool-catalog-builder | `createVersionedToolCatalog`, `toolRegistryCatalogSource` |
| A2 | Skipped. The renderer relay needs a trace binding and ingress ID contract that defines the trusted issuer, lifecycle, and what may cross the relay. | @jini-ai/agent-door | — |
| A3 | Skipped. The replay component and existing downstream pin are unspecified, so the release and exact retired pin cannot be verified. | — | — |
| A4 | Skipped. The requested selection criteria and which help, auth, or model probes they should gate are unspecified. Existing adapters intentionally permit missing version output. | @jini-ai/agent-runtime | — |
| A5 | Fixed (`7accf7129`). Polls for an accepted, byte-bounded response body from the configured discovery endpoint. Added a CAPABILITIES.md row. | @jini-ai/platform | `waitForHttpText` |
| A6 | Skipped. The existing registry claims once while an answer is in flight and checks strict expiry. Sharing consumption with the display needs a defined owner and a decision on whether a failed response burns the card. | @jini-ai/agent-door | `createApprovalRegistry` (existing) |
| A7 | Skipped. Requires the delete authorization boundary and a native receipt contract covering provenance, storage, and retry behavior. | — | — |
| A8 | Skipped. The index and marker formats and the atomicity and retry rules for async commit are unspecified. | — | — |
| A9 | Already fixed. Hosts can mount the bearer-only opaque-origin middleware on the specific asset route, retaining the default refusal elsewhere. | @jini-ai/http-kit/local-access | `createLocalAccessMiddleware` |
| A10 | Fixed (`788c80ff4`). Launches with distinct pipes available synchronously for readiness and native error listeners. Added a CAPABILITIES.md row. | @jini-ai/platform/process | `spawnPipedProcess` |
| A11 | Fixed (`fa8e2b22c`, `d04d567c1`). Serializes the strict built-in rules as JSON and applies them in the page before returning text. Added a CAPABILITIES.md row. | @jini-ai/diagnostics/redaction/secrets-only | `pageSecretRedactionRules`, `redactPageSecretText` |

| Verification | Before | After |
| --- | ---: | ---: |
| Platform package tests | 3,876 passed, 1 skipped | 3,880 passed, 1 skipped |
| Diagnostics package tests | 1,366 passed | 1,367 passed |

Platform and Diagnostics passed package typecheck. The preexisting catalog and local-access checks passed 9 and 26 tests respectively. The workspace build was blocked by a type error in the unchanged Plugins focus test. The repo-wide compiled API check requires missing build output. A direct compiled API comparison against the starting revision verified that both changed packages only added the intended exports. The product-identity and capabilities checks passed. After moving a stale ignored SQLite build directory to workspace scratch, the full guard ratchet passed with zero violations.


## PR fix/jenzi-gaps-B-1219
| Item | Status | Package | Export |
|---|---|---|---|
| B1 | Skipped — the exchange store owns run lifetime and checks binding identities. Window routing, ownership, and teardown triggers need a host contract. | `@jini-ai/daemon/surface-exchanges` | `createSurfaceExchangeStore` |
| B2 | Done — `ec1ea8953`. Existing redacting ring and rotating sink now have a tail reader with a shared byte budget across generations. | `@jini-ai/diagnostics/log-file` | `createLogBuffer`, `createRotatingLogFileSink`, `readLogFileTail` |
| B3 | Done — `91266b80e`, `b958ed835`. Shared helpers and aggregate cap documented in CAPABILITIES.md. The 2.4 MB cap preserves the existing allowance of eight 300 KB fonts. WOFF2 checks validate the envelope before use without decompressing font tables. | `@jini-ai/theming` | `isThemeFont`, `isThemeFontPath`, `isWoff2`, `maxPackageTotalFontBytes` |
| B4 | Skipped — Canvas already applies revision checks and store CAS. The requested screen and sketch verbs, payloads, and sketch revision ownership are unspecified. | `@jini-ai/canvas` | `createDesignCanvas` |
| B5 | Skipped — the admin port needs install source and trust inputs, a definition of linked-plugin refusal, and refresh hook ordering. | `@jini-ai/admin/agent-plugins` | `createAgentPluginsController` |
| B6 | Skipped — raw filename decoding and manifest lookup admission need an archive policy, including how to classify raw names and what to bound. The installer already refuses unsafe paths after decoding. | `@jini-ai/agent-plugins/lifecycle/yauzl` | `createYauzlAgentPluginArchiveReader` |
| B7 | Skipped — select the session store, define tool-scope equivalence, and decide how to handle resume records written with existing keys. | `@jini-ai/daemon` | — |
| B8 | Already fixed — `791f84417` provides the experimental opaque iframe and dedicated Worker binding. | `@jini-ai/sandbox/browser-worker` | `startBrowserFetchWorker` |
| B9 | Skipped — no matching provider-check migration was identified. The migration identifier or source schema and target vault entrypoint are needed. | Credential vault | — |
| B10 | Already fixed — `26ffaca62` gates admin-surface files on admission and a declared file, then delegates to the physically contained lifecycle reader. | `@jini-ai/agent-plugins/admin-surfaces` | `readAdminSurfaceFile` |
| B11 | Done — `859c8d90f`, `dee0892d7`. CAPABILITIES.md lists both bounded header readers. | `@jini-ai/core/primitives` | `readPngDimensions`, `readJpegDimensions` |
| B12 | Done — `6507964fc`. The current pointer persists prior restore IDs and pins their manifests during collection. Retention uses `historyLimit` (default 50, durable maximum 10,000). Added a CAPABILITIES.md row for the Node entrypoint. | `@jini-ai/vibecoding/node` | `openFileTreeProject` |
| Verification | Suite counts before → after: diagnostics 1,366 → 1,368; theming 60 → 68; core 3,708 → 3,711; vibecoding 397 → 398. The initial vibecoding run encountered stale dependency output (300 passed, 97 failed). The pinned rebuild refreshed the affected dependencies. The recursive workspace build separately stopped on a TypeScript error in an unchanged plugins test. | Changed packages | R5 product-identity, CAPABILITIES, why-comment, and targeted complexity checks passed. The full guard flagged an ignored SQLite build directory in the Cloud checkout and 14 vendor-neutrality violations, identical on the original base and branch head. |


## Numbering (authoritative; overrides the bullet count in the E2 report)
A1 live tool-catalog refresh/invalidation · A2 browser trace binding + ingress correlation for the shell renderer relay · A3 replay release and the pin it retires · A4 selective CLI discovery admission before native probes when version reporting fails · A5 CDP discovery response bodies · A6 first-claim card consumption from display with strict expiry · A7 delete authorization separate from undo + native tool receipt capture · A8 Jenzi app index format + colocated Trash markers with async commit · A9 route-scoped exception for opaque local asset origins · A10 early stdout/stderr piping for readiness-aware launch · A11 page-serializable secret redactor
B1 per-window surface exchange delivery/cleanup · B2 redact-on-write ring + rotating file sinks with bounded tail · B3 font helpers, aggregate limits, stricter WOFF2 · B4 screen and sketch commands with revision-aware Design mutations · B5 agent-plugin controller install/uninstall with linked refusal + refresh hooks · B6 typed unsafe ZIP-entry failures before normalization + bounded manifest lookup · B7 model/reasoning/tool-scope fences in the agent session key · B8 opaque browser Worker sandbox binding · B9 credential vault owns provider check migration · B10 admitted contained admin surface file access · B11 bounded PNG/JPEG dimension readers · B12 vibecoding durable prior revisions
