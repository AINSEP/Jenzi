# The listener assertion parsed service names as port numbers

- date: 2026-12-06
- agent: Codex direct
- caught_by: test failure

## What I was told to do

Verify that a scratch desktop opened no listeners outside its assigned port range.

## What I actually did

The first post-fix run of `apps/shell/e2e/instance-ports.test.mjs` parsed the ends of `lsof` socket names as numbers without requesting numeric output. The paired previews rendered and synced, but the socket assertion failed and the test had to be run again.

## Why it went wrong

On macOS, `lsof` mapped the port numbers to service names. The final test uses `-nP` to request numeric output.

## Possible guards (ideas only — not implemented)

- Check a representative line of system-command output on the target OS before relying on field parsing.
