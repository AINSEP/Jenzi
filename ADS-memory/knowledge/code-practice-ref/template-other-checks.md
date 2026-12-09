### CI on every push and PR (owner order, 2026-12-08)
Every app has GitHub Actions on every PR and every push to main running its gates plus the full deterministic suite: unit, integration and fixture tests. No real engine logins or owner accounts, so AI evals and demo cases stay out of CI. Private repos have a minutes cap: use one workflow with `concurrency: cancel-in-progress`, a `timeout-minutes` on every job (Tovu's route-coverage hung for 6 h per run without one), and cache installs.

### Other checks

- **Function shape:**
  - functions ≤50 lines (warning at 50, error at 80);
  - cyclomatic complexity ≤10 (Tovu admin ≤9);
  - cognitive complexity ≤10 (SonarJS);
  - expression and regex complexity warnings;
  - nesting ≤3;
  - `(required, optional = {})` arguments.
- **File size:** a ratchet on lines per file. 500 lines is a warning, never a blocker.
- **Dependency injection:**
  - custom hooks are injected as props (`check:hooks` ratchet);
  - no hardwired host access (a hardwiring audit ratchet);
  - env vars are read only at declared entry points against an env schema (`check:env`);
  - DB drivers are isolated behind their ports.
- **Vendor-neutral core:** no vendor CLI or model names in core packages (vendor-neutral ratchet, protocol-purity check).
- **Why-comments:** non-obvious code carries a why-comment (ratchet, checked against the merge base).
- **Errors and logs:**
  - plain-words errors with redacted details (error gate);
  - no raw error text or stacks in logs (log-safety ratchet);
  - no secrets in OpenAPI output.
- **Types and contracts:**
  - `tsc` on source and on tests;
