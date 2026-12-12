# Linked starter synthetic slice

Savant's revised design demonstrates storage, forms and validation, navigation and deep links, and permissions and roles through one ordinary Linked Board. This implementation brief records corrections identified by Gemini 4 Neon (High), the independent Software Architect, and source review. The fixture targets the synthetic Preview app and two fixture principals with allowed and denied Board operations. Jini's notifications package has its own independent slice.

## Shared behavior and face bindings

- Generate the ordinary Linked app through `apps.create` and exercise its existing Board add action. Reuse the current `BoardPort`, reducer, task title rule in `core/logic.ts`, and form orchestration. Share typed validation results and one Board-item route intent. Keep the 100-character title limit and existing UI behaviors. Extend the existing ports only where both face bindings need the operation. Use the current React and React Native primitives and pinned dependencies.
- Use the actual Linked paths `web/src/App.tsx`, `mobile/src/App.tsx`, and both existing `src/adapters.ts`. Use a same-document hash route for the Board item in the web face so refresh works on Linked Preview's static MPA origin. Preserve the current web design toggle. Handle initial state, warm navigation, back and resume at the appropriate adapter.
- Split the raw URI into authority, path and query. Split raw path segments and raw query pairs at their delimiters before percent decoding each segment or key/value exactly once. Check the raw authority and decode failures, control characters, traversal, decoded duplicates, encoded structural separators and path scope. Accept a return target only as a typed internal route inside the configured app base. The fixture exercises validation of that target and does not exchange or consume redirects.
- On mobile, validate the configured scheme/authority before adapting the path. Enable Expo Go's `exp://…/--/` prefix only for the explicitly bound development origin. Test cold and warm links, duplicate events, back and resume against the same route intent. The pure parser stays free of platform APIs. Guard the generated shared core against `node:*`, React Native, Expo, and DOM-runtime imports.

## Host and database proof

- Put trusted fixture composition and the memory and SQLite implementations under shell test support, outside every folder copied to the generated app. Generated `core/` contains shared client port/DTOs and app behavior. Preserve the ordinary token-scoped Board endpoint and the owner-only App Admin boundary. Use injected fixture transport to exercise the trusted acceptance behaviors.
- The fixture host derives scope and capabilities from its test identity registry. It validates the same task input again, even when a caller bypasses the form, and returns the same typed field errors. Cover allowed writes, known-scope denial, and opaque refusal of foreign scope. Derive the deduplication key from app, Preview environment, principal, operation and a request key bounded to 128 characters. Validate the command shape and title bounds before computing its fingerprint. Retain fixture receipts for the fixture lifetime.
- Use one scoped Board repository interface for both implementations. It supports the record reads and writes needed by the Board, an atomic declared commit for the Board record, fingerprint and receipt, and clearing one fixture scope. Keep migrations in the adapter. On a lost response, the test client treats the outcome as unknown and reconciles or explicitly replays the same key on this idempotent host. The same key with a changed valid payload conflicts. The client discards responses from the prior scope after an account switch.
- Use `node:sqlite` `DatabaseSync` in the Node 24.22.3 CI fixture, with an isolated temporary file and bounded transaction per commit. Require the same Board create, scoped read, invalid and denied write, duplicate after response loss, conflict, and scope-clear scenarios through memory and SQLite. Close and reopen the SQLite fixture across an additive v1-to-v2 fixture migration and check that existing data and receipts remain readable. This demonstrates interchangeable test-host repositories. Expo SQLite remains a separate opt-in adapter.

## Acceptance

Add behavioral checks to a CI-discovered shell test suite. Prove ordinary Linked generation and both linked action bindings, and check that generated files exclude host adapters. Use the existing standalone Add Face coverage for both directions, byte preservation, rollback, and legacy migration refusal. Keep a Web-only dependency check for zero Expo packages. Reuse the pinned Linked CI job for core/face typecheck, lint, and Android/iOS Metro bundles. State bundle, simulator, device, and hosted evidence according to what ran.

The current governance file was checked and is still the project template. There is no ratified project-specific constitution in that file.

[Original Savant starter design](app-factory-starter-savant-design.md) · [Starter design review](app-factory-starter-review.md)

Gemini 4 Neon (High) and the independent Software Architect approved this corrected brief for Savant/OpenCode. The revised Savant design is archived locally with SHA-256 `8002eadc967b734a782bf05952213dad3745c50637241c57448ae77d1b30dbff`. Implementation and CI follow.
