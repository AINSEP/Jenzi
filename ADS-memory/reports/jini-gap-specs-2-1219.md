# Jini gap specs for Jenzi · 2026-12-19 · Part 2

Source baseline `29d1918fa5908a5538fd91900eab11d27c7fab3f`. The two proposals follow the Design binary bodies and Android command wrappers rows in the [E2 report](https://github.com/AINSEP/Jenzi/blob/27bcea6c51e3deb3af3a0e24669885bad9d30207/ADS-memory/reports/overnight-e-1219-report.md#jini-gaps-for-jini-98).

## C1 · Bound Node HTTP and local readable bodies with one collector

**Done · spec. Replace** `features/design/src/server/assets.ts:10–21` and wire its callers at `assets.ts:58–60,86`, `features/design/src/server/captures.ts:72–77`, and `features/design/src/server/preview-shots.ts:66–87`. Map HTTP overflow in `apps/shell/server/api.ts:1029–1067` after the existing route and claim checks. Preserve the 8 MiB reference/preview limit and the 12 MiB capture-result limit in `features/design/src/contract.ts:28,31`. Design still owns image validation, JSON decoding, capture claims and board writes.

**Published API check.** The Cloud checkout had no installed `node_modules/@jini-ai` or sibling Jini checkout. Read the npm tarball export maps and shipped declarations and implementations for pinned versions, which also matched npm's latest tags. In `@jini-ai/http-kit` 0.7.20, `node-bridge` exports `readBoundedBody`; `dist/node-body.d.ts` requires an `IncomingMessage` and the implementation needs its headers and `complete` flag. It already uses a non-destructive iterator and delegates unread-upload disposal to the host. In `@jini-ai/core` 0.7.28, `contracts/server` exports `readBodyBytes` for Fetch requests; `dist/contracts/server/request-body.js` cancels the Fetch reader on overflow, which can close the underlying Node socket. The published APIs leave the shared Node/local collector gap open.

Proposed addition to `@jini-ai/http-kit/node-bridge`. Have the existing Node reader delegate to the same collector and preserve its public contract.

```ts
type BodySource =
  | { kind: 'http'; incoming: IncomingMessage }
  | { kind: 'local'; stream: Readable };

type ByteBodyResult =
  | { ok: true; bytes: Uint8Array<ArrayBuffer> }
  | { ok: false; reason: 'too-large' | 'interrupted' | 'aborted'
      | 'timeout' | 'invalid-chunk' | 'unsupported-encoding' };

declare function readBoundedBytes(
  input: { source: BodySource },
  options: { maxBytes: number; timeoutMs: number; signal?: AbortSignal },
): Promise<ByteBodyResult>;
```

One read owns one stream once. Require a nonnegative safe-integer byte budget and a positive finite supported timer value. Reject a declared HTTP length above budget before consuming chunks, and enforce the same inclusive budget on actual bytes for all sources, including chunked HTTP. Accept byte chunks, preserve their exact order and contents, and reject decoded text or non-byte chunks. Return an owned exact-length array only after clean end and, for HTTP, a complete message. Zero bytes are valid. No partial body is observable on failure. Stop collecting at the first terminal outcome. Arm the deadline for the entire read and make abort or timeout settle even when the stream has gone idle. Release the timer, listeners and retained chunks. Premature close or stream error maps to `interrupted`. Pre-abort consumes no bytes. On an unsuccessful local read, destroy the owned stream and observe cleanup errors. The Node adapter relinquishes its read without destroying the request or response socket. Track transport cleanup through response completion or peer disconnect.

**DECISION (security/protocol)** · Bounded drain for connection reuse or reply with `Connection: close` and stop the upload after flushing. Jenzi prefers close on HTTP overflow. Emit 413 with the existing JSON error envelope while the response is writable, then let Node close after the reply flushes. A bounded response-flush deadline can tear down a stuck connection. Do not wait for body EOF or resume an unbounded drain. Apply the same response lifecycle for an unread timed-out HTTP body with 408, and skip sending when the caller has disconnected. Prefer identity encoding and a 415 for compressed HTTP bodies over implicit decompression. Only an overflow from the inbound HTTP read maps to 413. The preview completion boundary should also settle the claimed job with safe error text and propagate the inbound refusal to the route, since its current catch turns read errors into job text and the route then returns 200. A failed local render or file read remains a Design error. Retry with a new body and, for a failed claimed capture, a fresh capture request. Never replay a partial body or publish an asset from it.

**Acceptance · A live over-limit upload receives 413 while local input keeps its exact bytes.** In one fixture, send an admitted chunked Design upload across the byte cap, withhold the terminating chunk and verify a complete 413 JSON response with connection close arrives without waiting for EOF. Verify zero writes. Run the same collector with local byte chunks totaling exactly the cap and assert exact byte equality, including NUL and non-UTF-8 bytes. Add one byte to a fresh local stream and assert `too-large`, stream disposal and zero writes.

## C2 · Capture bounded raw stdout from a direct subprocess

**Done · spec. Replace** the `execFile` wrappers at `apps/shell/server/android-driver.ts:15–21` and `features/preview/src/server/phone-usb.ts:7–13`. The wireless screenshot dispatch and conversion are at `android-driver.ts:131,140–146`; the USB `adb exec-out screencap -p` call and conversion are at `phone-usb.ts:46–51`. Keep Jenzi's device selection, focus and PID checks, PNG validation, and restricted environment construction. The shell maps missing adb and Maestro separately at `android-driver.ts:55–62`, including the specific Maestro fallback at `android-driver.ts:117–122`. USB capture retains its unavailable result on failure at `phone-usb.ts:52–55`. Text-command consumers explicitly decode bytes where needed.

**Published API check.** The pinned and latest `@jini-ai/platform` 0.7.12 npm tarball exports `shell` and `process`. The shipped `dist/shell.d.ts` exposes only string stdout/stderr for `execFileBuffered`; `dist/shell.js` uses `String(stdout).trim()` even when the child receives a buffer encoding. `execCommandViaLoginShell` delegates to the same text runner, and the process exports provide spawned handles or process probes. The released APIs leave the bounded raw stdout gap open.

Proposed addition to `@jini-ai/platform/shell` alongside the existing text runner.

```ts
type BinaryCommandResult =
  | { ok: true; stdout: Uint8Array<ArrayBuffer> }
  | { ok: false; reason: 'missing-binary' | 'spawn-failed' | 'io-failed'
      | 'aborted' | 'timeout' }
  | { ok: false; reason: 'output-limit'; stream: 'stdout' | 'stderr' }
  | { ok: false; reason: 'exit'; code: number | null; signal: NodeJS.Signals | null };

declare function execFileBytes(
  input: { command: string; args: readonly string[]; env: Readonly<NodeJS.ProcessEnv>; cwd?: string },
  options: { maxStdoutBytes: number; maxStderrBytes: number; timeoutMs: number; signal?: AbortSignal },
): Promise<BinaryCommandResult>;
```

Use a direct executable, literal argv, closed stdin, and exactly the host-supplied environment. Validate both byte caps and the positive supported timeout before launch. Use 4,000,000 bytes per pipe to preserve existing limits, with 3,000 ms for USB adb, 5,000 ms for wireless adb and 20,000 ms for Maestro. Drain stderr under its own cap without retaining it. Count raw bytes before retaining stdout and accept exactly the cap. A pre-aborted signal launches nothing. Latch the first terminal cause. On overflow, abort or deadline, discard buffered output immediately, kill the direct child with the existing forceful termination policy, close owned pipes and observe the child's exit before settling. A descendant holding a pipe open must not postpone cleanup past the deadline. Release listeners and timers on every path. Only exit zero plus complete pipe reads can yield an owned, exact-length stdout array. Expose no partial stdout, stderr, argv, environment values or raw child error messages on failure. Distinguish executable-not-found from other spawn errors and execution failures, so only the missing-Maestro case can trigger the host fallback.

**DECISION (security/protocol)** · Use a shell-mediated command or direct argv execution. Jenzi prefers direct argv with a caller-supplied allowlisted environment. The runner grants no device authority, and existing remote adb shell argument checks stay at the host. For output limits, prefer fail-and-kill over truncation or spilling to disk. No automatic restart even after a timeout or ambiguous exit, since the runner also serves device mutations. A fresh screenshot request repeats target admission and focus checks.

**Acceptance · A subprocess preserves PNG bytes and fails closed at the output limit.** Launch a fixture executable that writes a known PNG byte sequence across several stdout writes, including the PNG signature and arbitrary non-UTF-8 bytes, with a diagnostic on stderr. At exactly the cap, compare every returned byte with the fixture and verify the caller's base64 decodes back to the same PNG. Have the same executable emit one extra byte and stay alive. Assert a typed stdout-limit result with no bytes, prompt child termination and clean pipe closure.

## Verification

Both specs are complete in their respective report commits. This job changed one Markdown file. `tsrs` and `oxlint` were inapplicable. No local tests ran. Test inventory delta is zero. The acceptance cases above are specifications.
