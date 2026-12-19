# Jini extraction specs from Jenzi (12-18)

Reviewed Jenzi `dbd0c1d667` on `jenzi/real-ai-evals-1211` against the [capabilities check](jini-capabilities-check-1218.md), [swap report](jini-swaps-1218-report.md), sources and test assertions. This is a static review. No tests, builds or type checks ran.

Jini paths below start at `/Users/la/Programming/Jini` (checkout `b70860852`). I also checked the resolved package exports, declarations and implementations under Jenzi’s `node_modules/.pnpm/@jini-ai+*/`. Shell resolves core 0.7.27 locally while its manifest requests 0.7.28. Installed versions checked include platform, db and patched vibecoding 0.7.12, diagnostics and http-kit 0.7.20, and agent-plugins 0.7.24. The log-file and vault migration APIs below are on separate Jini refs. Neither is in the corresponding local install. Proposed signatures describe future work. Current signatures use declaration form, with inferred returns spelled out.

## 1. Bounded log ring, rotating file and tail

**Source** — `features/observability/src/server/log-buffer.ts:1-127`, `features/observability/src/server/log-file.ts:1-152`, `features/observability/src/server/index.ts:2-3`, and `apps/shell/server/composition/observability.ts:24-49,94-113`.

**Current API** — Base entry, level, source and metadata types come from `@jini-ai/core/contracts/site/platform-server-logs`.

```ts
interface IncidentLogMetadata extends ServerLogMetadata {
  readonly errorId?: string;
  readonly appVersion?: string;
  readonly jiniVersion?: string;
  readonly appId?: string;
  readonly revision?: string;
}
type IncidentLogEntry = ServerLogEntry & IncidentLogMetadata;
interface ServerLogAppendInput {
  readonly metadata?: IncidentLogMetadata;
  readonly level: ServerLogLevel;
  readonly source: ServerLogSource;
  readonly message: string;
}
interface ServerLogBuffer {
  append(input: ServerLogAppendInput): IncidentLogEntry;
  entries(): readonly IncidentLogEntry[];
  subscribe(required: { listener: (entry: ServerLogEntry) => void }, optional?: Record<string, never>): () => void;
}
interface CreateLogBufferRequired {
  readonly redact: (required: { text: string }, optional?: Record<string, never>) => string;
}
interface CreateLogBufferOptional {
  readonly metadata?: () => ServerLogMetadata;
  readonly maxEntries?: number;
  readonly maxBytes?: number;
  readonly maxMessageLength?: number;
  readonly now?: () => Date;
}
declare function createLogBuffer(required: CreateLogBufferRequired, optional?: CreateLogBufferOptional): ServerLogBuffer;
declare const DEFAULT_MAX_ENTRIES = 2_000;
declare const DEFAULT_MAX_BYTES = 2_000_000;
declare const DEFAULT_MAX_MESSAGE_LENGTH = 8_000;
interface LogFileFsPort {
  appendFile(required: { filePath: string; data: string }, optional?: Record<string, never>): void;
  size(required: { filePath: string }, optional?: Record<string, never>): number | null;
  rename(required: { from: string; to: string }, optional?: Record<string, never>): void;
  mkdirp(required: { dir: string }, optional?: Record<string, never>): void;
  readTail(required: { filePath: string; maxBytes: number }, optional?: Record<string, never>): string | null;
}
declare const nodeLogFileFs: LogFileFsPort;
interface LogFileSink {
  write(required: { entry: ServerLogEntry }, optional?: Record<string, never>): void;
  isHealthy(): boolean;
}
declare function createRotatingLogFileSink(required: { filePath: string }, optional?: { maxBytes?: number; fs?: LogFileFsPort }): LogFileSink;
declare function readLogFileTail(required: { filePath: string }, optional?: { maxBytes?: number; maxEntries?: number; fs?: LogFileFsPort }): ServerLogEntry[] | null;
```

**Proposed Jini API** — Extend `@jini-ai/diagnostics/log-file` on `origin/feat/log-file-sink` at `a3642d0ee` (`packages/diagnostics/src/log-buffer.ts:5-26,52-90`, `log-file.ts:12-30,89-134,176-187`). Keep its existing console path. Add structured append, subscription and typed JSONL tail so Jenzi can use the same storage engine for incidents. The branch's `LogEntry` currently carries `seq`, `at`, `level`, `source` and `message`. Its direct sink reconstructs that shape and its tail returns raw `string[]`. Jenzi needs its metadata to round-trip at the existing top-level JSON keys. File and buffer admission must redact message and allowed text fields before retaining them. The host supplies a metadata decoder that selects known fields and types. Jini reserves the base fields and defaults to its diagnostics redactor.

```ts
type LogMetadata<M> = { readonly [K in keyof M]: string | undefined };
type StructuredLogEntry<M extends LogMetadata<M>> = Readonly<ServerLogEntry & M>;
interface StructuredLogBuffer<M extends LogMetadata<M>> {
  append(input: Pick<ServerLogEntry, 'level' | 'source' | 'message'> & { readonly metadata?: M }): StructuredLogEntry<M>;
  entries(): readonly StructuredLogEntry<M>[];
  subscribe(input: { listener: (entry: StructuredLogEntry<M>) => void }): () => void;
}
type DecodeLogMetadata<M extends LogMetadata<M>> = (row: Readonly<Record<string, unknown>>) => M;
declare function createStructuredLogBuffer<M extends LogMetadata<M>>(input: {
  decodeMetadata: DecodeLogMetadata<M>;
}, options?: { metadata?: () => M; now?: () => Date; maxEntries?: number; maxBytes?: number; maxMessageLength?: number }): StructuredLogBuffer<M>;
declare function createStructuredLogFileSink<M extends LogMetadata<M>>(input: {
  filePath: string; decodeMetadata: DecodeLogMetadata<M>;
}, options?: { maxBytes?: number; keepFiles?: number }): {
  write(input: { entry: StructuredLogEntry<M> }): boolean;
  isHealthy(): boolean;
};
declare function readStructuredLogFileTail<M extends LogMetadata<M>>(input: {
  filePath: string; decodeMetadata: DecodeLogMetadata<M>;
}, options?: { maxBytes?: number; maxEntries?: number; keepFiles?: number }): StructuredLogEntry<M>[] | null;
```

**Stays in Jenzi** — `observability/incidents.jsonl`, incident-only capture, app filtering, revision metadata, release and trace context, metadata decoding for Jenzi's incident fields, and the incident-ID merge of disk and memory on write failure. Select two files total and preserve existing `.1` files. Keep the file out of console capture.

**Edge cases** — Jenzi starts sequence numbers at 1. Per-entry metadata overrides host defaults, then base fields win. Only the message goes through the supplied redactor. The ring uses `Math.max(1, …)` for each cap, counts UTF-16 message units including the truncation suffix, evicts oldest first and keeps a lone oversize entry. Snapshots copy the array only. Subscribers run synchronously and a throwing listener is ignored.

The first write creates parents and checks size. Rotate a nonempty file to `.1` before a line would take it over 5,000,000 UTF-8 bytes. A single larger line still writes. Append synchronously with mode `0600` on creation. A thrown write or rotation error disables this sink. Tail defaults to 2,000,000 bytes, spending the budget on the active file first using stat sizes, then returning archive rows first. Two null stats give `null`. Stat and open errors look like absence, later read errors can propagate. The parser skips invalid JSON and checks only the five base field types. A valid final row needs no newline. Rotation can race these reads. `maxEntries: 0` currently returns all rows via `slice(-0)`.

**Proposed differences** — Use Jini’s frozen records and serialized UTF-8 caps. A ring oversize append returns its entry without retaining it. Define subscriber delivery independently so a file-eligible incident still reaches the sink. Use `keepFiles: 2` on both sides, one writer per path, a shared byte budget across reads and an empty result for a zero entry limit. A dropped oversized disk record can return `false` while the sink stays healthy. Track that return in Jenzi so the memory merge also runs on a drop.

**Existing tests** — `apps/shell/e2e/observability.test.mjs:57-106` covers restart, rotation, private mode and sink failure. Keep the integration but replace its `appendFileSync` call count at `:93-105` with observable failure and memory-fallback checks when the writer changes. Move the underlying rotation and failure cases into Jini's existing `packages/diagnostics/src/__tests__/log-file.test.ts`. That file already covers retention, torn writes, UTF-8 boundaries, oversize records and direct-sink redaction. `packages/diagnostics/src/__tests__/log-buffer.test.ts` already covers wraparound, byte limits and redaction. Add structured metadata round-trip, subscription and the byte-bounded typed tail there. Keep `apps/shell/e2e/observability-agent.test.mjs:56-96` and `apps/shell/e2e/observability-generated.test.mjs:88-163` for app scoping and the incident producer.

**Jenzi deletes afterwards** — Delete `log-buffer.ts:1-127` and `log-file.ts:1-152` under `features/observability/src/server`, and the exports in `features/observability/src/server/index.ts:2-3`. Switch `apps/shell/server/composition/observability.ts:15,29-33,94-103` to the Jini structured API. Keep the 2,000-entry read/merge limit at `:97,101`, define the incident fields there, remove the cast at `:100` and update capture status at `:111` for the new sink semantics. Retire stale direct-import records in `development/scripts/boundaries-baseline.txt:31-32`.

**Dependencies** — The current ring has only core contract type imports and works in either runtime. The file implementation uses Node `fs`, `path` and `Buffer`. The existing Jini ring uses `node:buffer` and diagnostics redaction, so the proposed `log-file` entry is Node-only.

## 2. Capture bounded source changes during an AI turn

**Source** — `apps/shell/server/turn-changes.ts:11-49,81-121,122-283,285-309`. `apps/shell/src/shared/contracts.ts:25,59-86` defines the snapshot and diff. `apps/shell/server/projects.ts:19-51,145,152-173,193-194,214-286,567,627,641-659,706-711` supplies the file policy, initial and final revisioned reads and the synchronous listing used at completion.

**Current capture API** — `list` and `undo` remain host operations. `finish` returns the original source with journal changes, including provenance flags. The signature below describes the inferred result structurally.

```ts
type Files = Record<string, string>;
type Change = WorkspaceTurn['changes'][number];
type NativeToolEvent =
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; toolUseId: string; isError?: boolean };
declare function createTurnChanges(location: (id: string) => string, maxTreeBytes: number): {
  begin(id: string, source: WorkspaceSource, cwd: string, listSource: () => string[], sourceLimit: (path: string) => number | undefined, previewRepair?: true): {
    turnId: string; observeNativeTool(event: NativeToolEvent): void;
  };
  committed(id: string, before: Files, result: WorkspaceSource, actor?: string): void;
  finish(id: string, turnId: string, read: () => Promise<WorkspaceSource>): Promise<(Omit<WorkspaceSource, 'changes'> & { changes: WorkspaceTurn['changes']; untrackedNativeEdit?: true }) | undefined>;
  list(id: string): Promise<WorkspaceTurn[]>;
  undo(id: string, turnId: string, signal: AbortSignal, read: () => Promise<WorkspaceSource>, apply: (source: WorkspaceSource, patch: Files) => Promise<WorkspaceSnapshot>, approve?: (paths: string[]) => boolean): Promise<WorkspaceUndo>;
};
declare function changedFiles(before: Files, after: Files): WorkspaceSource['changes'];
```

**Proposed Jini API** — Use `@jini-ai/vibecoding/node` for bounded immediate reads and `@jini-ai/vibecoding/core` for capture state and receipt construction. `TurnContentChange` already has `id`, nullable `before` and `after`, and optional `unverified` and `interleaved` flags. `TurnChangeReceipt` already carries `turnId`, `changes` and optional `untrackedChanges`. Continue using the existing guarded project reader for revisioned before and after captures. The synchronous tree API handles the separate native-tool checkpoint. Callers provide canonical roots and normalized workspace-relative paths, and Jini enforces containment and limits.

```ts
type TurnTree = Readonly<Record<string, string>>;
type TurnTreeRevision = { readonly files: TurnTree; readonly generation: number };
type TurnTreeCaptureResult =
  | { readonly ok: true; readonly files: TurnTree; readonly byteLength: number }
  | { readonly ok: false; readonly reason: 'incomplete' };
declare function readTurnFileSync(input: { root: string; path: string; maxBytes: number }): string | undefined;
declare function captureTurnTreeSync(input: {
  root: string; listPaths: () => readonly string[]; maxBytesForPath: (path: string) => number | undefined; maxTreeBytes: number;
}): TurnTreeCaptureResult;
declare function diffTurnTrees(input: { before: TurnTree; after: TurnTree }): readonly TurnContentChange[];
interface TurnChangeCapture {
  noteNativeWrite(input: { id: string; after: string | null; unverified?: true }): void;
  discardNativeWrite(input: { id: string }): void;
  markUntracked(): void;
  noteNativeTree(input: { files: TurnTree }): number;
  observedContent(input: { id: string }): string | undefined;
  checkpoint(input: { source: TurnTreeRevision; canAttributeNativeWrites: boolean; pendingShell: boolean }): void;
  committed(input: { before: TurnTree; after: TurnTreeRevision; changes: readonly TurnContentChange[]; attributed: boolean; canAttributeNativeWrites: boolean; pendingShell: boolean }): void;
  finish(input: { source: TurnTreeRevision }): TurnChangeReceipt;
  hasUnresolvedNativeWrites(): boolean;
}
declare function createTurnChangeCapture(input: { turnId: string; initial: TurnTreeRevision }): TurnChangeCapture;
```

**Stays in Jenzi** — `files/` location, layout inclusion and naming rules, ignored directories, the 400-file and depth-32 limits, the 64,000-byte per-file default, 416,000-byte root lockfile exception and 3,424,000-byte tree cap. Keep provider event interpretation (`turn-changes.ts:51-79,141-183`), the active turns grouped by app, pending shell count, write coordination, repair flags, journal path and version, Undo confirmation policy and preview refreshes. Pass proposed receipt IDs through the existing `path` field and map `untrackedChanges` to `untrackedNativeEdit` for the journal and UI.

**Edge cases** — Start with the supplied tree. The revisioned host read compares generation and revision ID, retries up to three times and rejects case collisions in path prefixes. On finish, wait for an in-process save, read once through that adapter, then call `checkpoint` on every active capture, including the finishing one. Skip older generations before processing pending shells. Pass the final source to `finish` for fallback only. At commit, reconcile the pre-save tree first, then attribute the saved batch by actor. A pending shell needs an unverified diff at either boundary even before its result arrives.

Named receipts require explicit `isError === false`. Resolve relative to the root, exclude the root itself, compare case-insensitively on Windows for containment and normalize separators to `/`. A named file must match its realpath exactly, be regular, fit the per-file cap, read exactly its stated length with stable mtime/ctime and decode as fatal UTF-8 with BOM preserved. Empty is valid. An unreadable file or mismatch with a replayable edit clears that receipt and marks the turn untracked. Path-only evidence stays unverified. Bash takes a whole snapshot even on error. A failed listing/read or excess total UTF-8 bytes discards that entire snapshot. A malformed path list or successful pathless patch with no observed delta also marks the turn untracked.

Only a lone turn may attribute native receipts. On disk mismatch retain the reported intent and mark the path interleaved. Unverified changes use the initial value. Keep interleaved net-zero changes, drop other net-zero changes and sort final paths by `localeCompare`. The plain diff uses `.sort()` and distinguishes absence from empty text. For an untracked turn, append only missing initial-to-final differences as unverified, preserving foreign flags. Clear the marker only if this adds rows. On read failure persist an empty untracked turn if untracked, pending or holding receipts, rethrow and always remove the turn. Keep the journal lock, newest ten records and pre-v2 unverified conversion in Jenzi. Jini’s existing `createTurnChangeReceipt` keeps unverified net-zero evidence and sorts by code unit. Preserve the Jenzi rules explicitly.

**Existing tests** — Under `apps/shell/e2e/`, `linked-web-face.test.mjs:57-148` checks lock and source limits, 400/401 files, multibyte exact/overflow checkpoints and fallback history. `workspace-undo-native-receipt.test.mjs:113-194` checks named receipts, later saves and a pathless patch. `workspace-undo-native-owner.test.mjs:13-69` checks competing owner edits. `workspace-undo-unverified.test.mjs:82-269` covers path-only saves, single-use offers and Bash. `workspace-undo.test.mjs:18-147` covers journal, deferred deletion and interleaving. Move generic byte, incomplete-capture and attribution cases to Jini. Keep host limits, adapters, journal and approvals here. Jini’s `packages/vibecoding/src/core/__tests__/turn-change-receipts.test.ts:19-82` covers the coalescing, conflict, missing-read and conditional-apply cases. Add capture tests alongside.

**Jenzi deletes afterwards** — Remove the synchronous fs import at `apps/shell/server/turn-changes.ts:2`, `changedFiles` from `:8` and the local receipt type at `:12`. Keep `Change` at `:11` for journal mapping. Replace `:24,27-49,81-91,122-140,186-218,228-233,245-268` with calls to the capture APIs, and use the Jini file reader at `173-175`. Keep turn ID, timestamp, repair flag and pending count. Replace the duplicate capture fields at `:17-21,114-117` with the Jini capture handle, route evidence writes in `159-180` through it, and use its unresolved state plus the host pending count at `:269-282`. Replace the local diff body in `apps/shell/src/shared/contracts.ts:67-71` with a `diffTurnTrees` adapter mapping `id` to `path`. Keep the `changedFiles` wrapper for `apps/shell/src/features/workspace/hooks.ts:4,133-139`, which calculates UI changes between revisions. Keep the `projects.ts:145,567,627,641-652,706-711` host call sites and route them through the adapter. Chat continues to enter through `apps/shell/server/composition/slices/chat.ts:78-79` and `features/chat/src/server/agent.ts:545-591,672,710`. Also retain the new-app entry at `apps/shell/server/project-tools.ts:719-720`.

**Dependencies** — Node `fs`, `path` and `Buffer` for trusted file reads. Core `pathContains` for lexical containment and Web `TextDecoder` for UTF-8. Core diff and receipt state work in both runtimes. The Jenzi adapter still uses `node:crypto`, `fs/promises`, `@jini-ai/core` errors, `@jini-ai/platform/fs` locks and atomic writes, workspace contracts and `reverseChanges` for journal and Undo.

## 3. Browser fetch-handler sandbox

**Source** — `apps/shell/src/composition/slices/local-server-worker.ts:1-57` generates the worker and frame document. `:59-106` owns the browser-facing RPC. The requested `1-55` range ends before the document helper closes. `apps/shell/src/composition/slices/local-server.hooks.ts:4-13,22-81` is the host caller.

**Current API**

```ts
type RoomRequest = { requestId: string; method: 'POST' | 'GET'; path: string; body: string; contentType: string };
type Result = { status: number; body: string; contentType: 'text/plain' | 'application/json' };
declare function startRoomWorker(source: string, ready: () => void, failed: () => void): {
  request(input: RoomRequest, respond: (result: Result) => void): void;
  dispose(): void;
};
```

**Proposed Jini API** — `@jini-ai/sandbox/browser-fetch` owns the frame, worker, protocol and result validation. Use a documented bundle contract exporting a fetch handler through a fixed Jini binding so the host compiler and worker agree. The browser entry accepts the compiled bundle as a string. The response cap is a fixed safety limit.

```ts
type BrowserFetchRequest = { requestId: string; method: 'GET' | 'POST'; path: string; body: string; contentType: string };
type BrowserFetchReply = { status: number; body: string; contentType: 'text/plain' | 'application/json' };
interface BrowserFetchSandbox {
  request(input: BrowserFetchRequest, respond: (reply: BrowserFetchReply) => void): void;
  dispose(): void;
}
declare function startBrowserFetchSandbox(input: {
  source: string; onReady: () => void; onFailure: () => void;
}, options?: { mount?: HTMLElement; title?: string }): BrowserFetchSandbox;
```

**Stays in Jenzi** — Saved entry validation, import-free esbuild invocation, loopback/LAN selection and approval, HTTP path capability and session/lease routing, HTTP timeouts, window identity, stop on leave, and the panel and error copy. See `apps/shell/server/local-server-entry.ts:25-73`, `apps/shell/server/local-server.ts:22-114,118-147`, `apps/shell/server/local-server-http.ts:5-19,22-83` and `apps/shell/server/api.ts:1135-1147`. The hook receives a session envelope. Only method, path, body and content type cross the request port. Keep the HTTP listener’s independent method, size and reply checks.

**Edge cases** — The hidden iframe permits scripts and omits same-origin permission. Its nonce and CSP restrict loading and outbound connections. Handler source passes as message data, and the worker hides `importScripts`, `Worker` and `SharedWorker`. A readiness signal gates the frame relay, with one reply port per request. Duplicate pending IDs are ignored. The listener enforces GET/POST. The worker builds `https://app.invalid` plus path, omits credentials and sends a body only for POST. Missing `jenziApp.default.fetch`, worker errors or invalid replies signal failure. A silent startup relies on the host deadline. Replies must be text with an integer 200–599 status outside the redirect range. JSON is the only preserved MIME, with plain text as fallback. Both worker and host cap replies at 65,536 UTF-8 bytes. The worker currently buffers the full text before measuring. Disposal closes pending reply ports and the control port and removes the frame. Only the worker message callback revokes the blob URL today. The worker error callback signals failure and terminates the worker. Add explicit error-path revocation in Jini. The current worker API has no CPU or memory budget of its own.

**Existing tests** — `apps/shell/e2e/local-app-server.test.mjs:91-132` checks state across POSTs, blocked outbound fetch, no DOM, Node or forwarded credentials, and shutdown on Stop or disconnect. It does not assert the reply-size boundary, invalid statuses, duplicate IDs or blob cleanup. Add those cases. Move the generic browser isolation and request/reply assertions to Jini browser coverage. Keep the full room integration and `:133-177` in Jenzi for listener lifecycle, invalid commands and LAN approval. The local Jini source exposes `@jini-ai/sandbox/node-worker` for Node workers. Its `packages/sandbox/src/node-worker/__tests__/per-call-runner.test.ts:76-122` covers Node factory, limits, replies and termination. No sandbox package is installed in this Jenzi tree.

**Jenzi deletes afterwards** — Delete `local-server-worker.ts:1-106`. Switch `local-server.hooks.ts:4,9,13,51-63` to the Jini worker and types. Add the new sandbox dependency to `apps/shell/package.json`. Update `globalName` in `apps/shell/server/local-server-entry.ts:31` to match Jini's contract.

**Dependencies** — Browser-only `Document`, `HTMLElement`, iframe sandbox and CSP, Web Crypto `randomUUID`, Blob URLs, Worker and MessageChannel, `TextEncoder`, `Request` and `Response`. The compiler, listener and lease implementation remain Node-side host dependencies.

## 4. Open provider IDs and vault-owned schema

**Source** — `features/ai-providers/src/credentials.ts:16-49,54-125`, `features/ai-providers/src/credentials-schema.sql:1-15`, and `features/ai-providers/src/settings.ts:79-109` plus `features/ai-providers/src/vendor.ts:6-21`.

**Current API**

```ts
declare function ensureCredentialSchema(db: DatabaseSync): void;
```

**Proposed Jini API** — Installed `@jini-ai/db/secrets-vault` exposes the repository and row types (`provider: string | null`). Jini `origin/fix/app-gaps-1218` at `ae44dd791` adds migration data in `d3d1e08c4`. The tuple below is from `packages/db/src/secrets-vault/migrations/index.ts:6-10`, with `up` from `0000_secrets_vault_schema.ts:63-69`. Run it through `@jini-ai/db/migrate` on the shared kernel before binding the repository.

```ts
export const secretsVaultMigrations = [{
  id: "0000_secrets_vault_schema",
  checksum: "e529227a29898e45b38cb16bd78066e82170c2bdf68b9dba6955386e73976745",
  up,
}] as const satisfies readonly MigrationStep<KyselyKernel<unknown>>[];
declare function runMigrations<DB>(typedKernel: KyselyKernel<DB>, steps: readonly MigrationStep<KyselyKernel<unknown>>[], options: MigrationOptions): Promise<MigrationReport>;
```

**Adoption blocker** — On that branch `packages/db/src/secrets-vault/repo.sql.ts:174-178` validates new or changed non-null providers against `packages/core/src/provider-registry.ts:17` (`/^[a-z][a-z0-9_]{0,63}$/`). An unchanged legacy ID survives, but saving or switching to `google-gemini` fails. Jini itself supplies that ID in `packages/integrations/src/media-providers/ui-defaults.ts:131`. Accept the catalog’s hyphenated IDs in the vault write path before switching. Keep exact IDs and protocol/endpoint matching. Test first save, provider switch and reopening an existing hyphenated row.

**Stays in Jenzi** — The `execution-settings.sqlite` location, WAL/busy timeout and kernel adapter, a dedicated vault migration ledger name, personal-execution owner scope, one credential per principal, keyring binding, masked status, and the chosen provider/endpoint pairing from `vendor.ts`. For fresh databases, preserve the one-slot rule with host-owned transactional enforcement or a host-scoped unique index. Jini’s fresh schema groups default and label indexes by provider. Preserve Jenzi’s `UNIQUE(workspace_id,kind,principal_id)` for personal execution before writes. `findOne` ignores provider and takes one row.

**Edge cases** — Today a fresh database gets the preset-derived CHECK. An exact current schema is a no-op. An older schema must match except for a prior provider list that is a subset of current presets, with no detected dependent schema object. An immediate transaction rechecks the schema, copies rows and rolls back on failure. The branch migration (`0000_secrets_vault_schema.ts:6-69`) matches an inline SQLite provider CHECK by pattern, without comparing the whole schema or preset set. An unmatched CHECK is left in place even if the ledger records the step. For a match it rebuilds from the original DDL minus that CHECK, copies named columns, and recreates explicit indexes and triggers. It refuses a rebuild with inbound foreign keys. Use a dedicated ledger and the runner transaction. Copy the original IDs, scopes, provider, sealed columns, revision, hints, metadata and timestamps as-is. The existing sealed values and current keyring carry forward without opening or resealing rows. Keep the old and widened Jenzi fixtures. A fresh Jini vault also supports PostgreSQL. An incompatible host schema needs an explicit migration before adoption.

**Existing tests** — `apps/shell/e2e/ai-providers.test.mjs:43-59,271-350` patches a real sealed row into the old SQLite shape, restarts, opens the existing credential and saves and discovers newer presets while checking endpoint pairing. Move the exact legacy DDL and row-preservation fixture into Jini's `packages/db/src/secrets-vault/__tests__/migration.test.ts`, on the same feature ref. Lines 48-89 compare rows and check index preservation, repeat runs and refusal of inbound foreign keys. Lines 95-119 exercise fresh SQLite and PGlite writes and explicitly reject `new-provider`. Keep the provider, restart and non-disclosure assertions in Jenzi. Install the old DDL explicitly in a disposable profile with no vault ledger entry. After adoption, the test’s initial save would leave a completed ledger. Replacing just the table would skip the migration on restart. Preserve the settings-definition narrowing separately. Keep `apps/shell/e2e/ai-providers.test.mjs:352-466` for saved credential discovery, masking, restart and disconnect.

**Jenzi deletes afterwards** — Delete `credentials.ts:16-49`, its schema-only imports at `:2,5`, and `presets` from `:11`. Delete `credentials-schema.sql:1-15`. Update `features/ai-providers/src/settings.ts:12-15,102-105` to create the kernel, await the Jini migration and then bind credentials. Replace the legacy table setup at `ai-providers.test.mjs:288-295` and retain `:296-299`. Keep `settings-schema.sql` and `settings.ts:85`.

**Dependencies** — Current helper uses Node `fs` and `node:sqlite` plus Jenzi's preset catalog. Jini uses Kysely, `db/kernel`, dialect schema helpers and `db/migrate` through the server-side database adapter. Provider networking and the keyring stay outside the migration.

## 5. Admin-surface host seams

**Source** — `features/plugins/src/admin-surfaces-jini078.ts:1-45`, `features/plugins/src/surfaces.ts:7-62`, `features/plugins/src/ports.ts:4-17` and `features/plugins/src/service.ts:24-48`. The requested `1-41` range omits the adapter's unexpected-error branch.

**Current API**

```ts
type ServeResult =
  | { readonly ok: true; readonly body: string; readonly headers: Readonly<Record<string, string>> }
  | { readonly ok: false; readonly reason: 'disabled' | 'not-found' | 'not-declared' };
declare function admittedPlugin(service: PluginsService, pluginId: string): Promise<InstalledPlugin | undefined>;
declare function containedRead(root: string, filename: string): Promise<string>; // private today
declare function serveAdmittedFile(service: PluginsService, pluginId: string, descriptor: AdminSurfaceDescriptor, path: string): Promise<
  | { readonly ok: true; readonly body: string; readonly headers: Readonly<Record<string, string>> }
  | { readonly ok: false; readonly reason: 'not-declared' }
  | { readonly ok: false; readonly reason: 'not-found' }
>;
```

**Proposed Jini API** — Expose the header's three seams in `@jini-ai/agent-plugins/admin-surfaces`. Use a Node subpath for the realpath reader. `packages/agent-plugins/src/admin-surfaces/contribution.ts:44-53` already exports `readAdminSurfaceFile`. It requires a `LoadedAdminSurface` and calls `adminSurfaceFileHeaders` internally. The latter is absent from the public barrel. Share that implementation inside Jini and remove Jenzi’s dummy `packageRoot: ''`. The checked-out Jini also has a bundled-package trust gate and page-read capability in `packages/agent-plugins/src/lifecycle/trusted-plugin-files.ts:73-81,108-124`. Preserve that trust path and let hosts explicitly supply admission for their own installed UI surfaces.

```ts
interface AdminSurfaceAdmissionPorts<P extends { readonly enabled: boolean }> {
  isEnabled(input: { pluginId: string }): boolean;
  get(input: { pluginId: string }): Promise<P | undefined>;
}
declare function admitAdminSurfacePlugin<P extends { readonly enabled: boolean }>(input: {
  pluginId: string; ports: AdminSurfaceAdmissionPorts<P>;
}): Promise<P | undefined>;
type AdminSurfaceTextRead = { readonly ok: true; readonly body: string } | { readonly ok: false; readonly reason: 'not-found' };
declare function readContainedAdminSurfaceText(input: { packageRoot: string; filename: string }): Promise<AdminSurfaceTextRead>;
declare function serveDeclaredAdminSurfaceFile(input: {
  descriptor: AdminSurfaceDescriptor; path: string;
  readText(input: { filename: string }): Promise<AdminSurfaceTextRead>;
}): Promise<
  | { readonly ok: true; readonly body: string; readonly headers: Readonly<Record<string, string>> }
  | { readonly ok: false; readonly reason: 'not-found' | 'not-declared' }
>;
```

**Stays in Jenzi** — Activation cache and registry, package-root selection, fallback to the memory registry, owner/HTTP checks, route prefix, the mapping of disabled versus missing, plugin actions and UI copy. Pass an admitted surface and a reader restricted to its package to the file helper. The current `serveAdmittedFile` assumes the caller already checked admission.

**Edge cases** — Admission needs both the host enable check and an enabled registry row. Refuse an undeclared path before I/O. The Node reader permits a physical parent path, rejects a root whose realpath differs from the real parent plus basename (it cannot detect a same-path directory replacement), and checks that the resolved file is strictly within the root using the platform separator. An undefined fallback read, containment failure or `ENOENT`, `ENOTDIR`, `ELOOP` or `EISDIR` maps to `not-found`. In-root symlinks are allowed when the final target is strictly contained. Unexpected I/O failures propagate. The current check and read are separate filesystem operations, and admission is a point-in-time check. Carry those limitations into the contract. Use the trusted installed root or an explicit host reader for non-disk registries.

**Existing tests** — `features/plugins/src/__tests__/surfaces.test.ts:16-65` covers disabled and enabled listing, strict headers, undeclared paths, missing assets and out-of-root links. Move the admission, contained-read and header assertions into Jini `packages/agent-plugins/src/admin-surfaces/__tests__/`, alongside `admin-surfaces.security.test.ts`. Keep the plugin host integration and `surfaces.test.ts:66-79` action/frame assertions. `features/plugins/src/__tests__/folder.test.ts:30-38` covers a related install-time link refusal and stays with the installer.

**Jenzi deletes afterwards** — Delete `features/plugins/src/admin-surfaces-jini078.ts:1-45`. Replace the import plus calls at `features/plugins/src/surfaces.ts:12,31,36,47` with Jini admission and serving calls. Bind the existing root and fallback reader there. `surfaceOf` still serves actions and bootstrap at `:49-59`.

**Dependencies** — Node `fs/promises` and `path` for the current reader, core `pathContains`, Jini admin-surface descriptor and header logic, and the Jenzi service type. Admission and declared-file composition can run in either runtime through injected ports. The concrete path reader is Node-only.

## 6. PNG and JPEG header dimensions

**Source** — `features/design/src/server/assets.ts:5,23-50,58-60,75-86`, `features/design/src/contract.ts:18-19,28-31`, `features/design/src/server/preview-shots.ts:6,77-85` and `features/design/src/server/captures.ts:4,83-90`.

**Current API**

```ts
type ImageMime = 'image/png' | 'image/jpeg';
declare function imageHeader(bytes: Buffer): { mimeType: ImageMime; width: number; height: number };
```

**Proposed Jini API** — Add beside `hasPngSignature` and `hasJpegSignature` in `@jini-ai/core/primitives`. Separate header recognition from the application's size policy by returning a value or `undefined`. Use the view's byte offset when reading from a subarray.

```ts
type PngJpegDimensions = { readonly mimeType: 'image/png' | 'image/jpeg'; readonly width: number; readonly height: number };
declare function readPngJpegDimensions(input: { readonly body: Uint8Array }): PngJpegDimensions | undefined;
```

**Stays in Jenzi** — 8,000-pixel side limit and its error, upload byte limit, accepted board types and file extensions, data-URI import, board layout, and phone and capture-tile dimension checks.

**Edge cases** — Jenzi requires the eight PNG signature bytes, at least 33 bytes, first chunk length 13 and `toString('ascii', 12, 16) === 'IHDR'`. Width and height are unsigned big-endian words at 16 and 20. Prefer exact tag bytes in Jini. JPEG starts `FF D8 FF`. Skip fill bytes and length-delimited segments until SOS, EOI, missing marker or invalid length (under two or past the view). Accept SOF C0–CF except C4, C8 and CC with length at least eight. Read height then width at length-field offsets +3 and +5. A shorter but bounded SOF is skipped. Zero dimensions or no recognized header raise Jenzi’s invalid-image error. Jini should return `undefined` there. Neither path decodes pixels, checks PNG CRCs or verifies the complete file.

**Existing tests** — `features/design/__tests__/image-add.test.ts:8-9,31-53` covers a real PNG, a PNG data-URI module and invalid paths or content. `features/design/__tests__/preview-shot.test.ts:51-86` covers regular screenshot acceptance and a wrong-sized phone PNG refusal. `apps/shell/e2e/design-recreate.test.mjs:17-89` exercises a PNG board reference and tiled PNG capture. Keep the product flows. Move the small PNG fixture and dimension assertion to Jini package tests and add standalone malformed/short PNG, JPEG marker, positive dimensions and subarray cases there. The inspected Jenzi tests exercise PNG. Jini's existing `packages/core/src/primitives/__tests__/image-signatures.test.ts:70-92` covers signature recognition.

**Jenzi deletes afterwards** — Delete the parser logic at `features/design/src/server/assets.ts:24-47` and replace it with a call to the Jini primitive plus the current invalid-image error. Keep `imageHeader` as a thin wrapper with the side limit at `:48`. Keep both signature imports at `assets.ts:5` for data-URI fallback at `:81-85`. The three callers at `assets.ts:60`, `preview-shots.ts:79` and `captures.ts:89` keep using that wrapper.

**Dependencies** — The current parser uses Node `Buffer`, core signature helpers and local `ImageMime`, `maxReferenceSide` and `invalid`. The proposed `Uint8Array`/`DataView` primitive works in either runtime.

## 7. Serializable redaction for browser diagnostics

**Source** — `apps/shell/src/shared/preview-errors.mjs:3-21,75-86,107-122`. Server calls at `apps/shell/server/api.ts:24,527-528,544,552`, `apps/shell/server/project-tools.ts:44,869` and `apps/shell/server/chat-inspection.ts:6,116`.

**Current API**

```ts
declare function redactPreviewMessage(text: string, limit: number): string;
```

**Proposed Jini API** — Pair a serializable diagnostic redactor with `@jini-ai/diagnostics/redaction/secrets-only`. Derive the supported credential shapes and labels from the shared policy. Jini’s `packages/diagnostics/src/core/secrets-only.ts:460` declares `redactSecretShapes({ text, policy }: { text: string; policy: RedactionPolicy }): SecretRedaction` with `readonly text: string` and `readonly redactions: number`. Keep full server-side redaction at ingress. Expose self-contained function source and the matching direct callable for contexts where only a small script can be injected. Contract tests should compare their output on the same inputs. Generate a script-safe expression from trusted package code and options.

```ts
type SerializableDiagnosticRedactor = {
  readonly redact: (text: string, limit: number) => string;
  readonly functionSource: string;
};
declare function createSerializableDiagnosticRedactor(options?: {
  maxInputChars?: number; maskLocations?: boolean; replaceAsciiControls?: boolean;
}): SerializableDiagnosticRedactor;
```

**Stays in Jenzi** — 500-character preview messages and 700-character inspection messages, URL/path masking choices and display policy, the `jenzi:preview-runtime-error` event, fallback error copy, `installReporter`, screenshot messaging, render-fault handling and console forwarding. Server validation stays in Jenzi. The browser report and server sanitization both keep running.

**Edge cases** — Today the function processes at most 4,096 UTF-16 code units, masks common URL and path forms, recognizes authorization headers, bearer tokens, common typed tokens and labeled secrets, replaces ASCII control characters with spaces, trims, then cuts to the caller's limit. The control pass replaces U+0000–001F and U+007F only. Unicode still participates in masking, trimming and UTF-16 slicing. It takes strings only. Host fallback handles an empty result. The existing helper is heuristic redaction and can lose context at a truncation boundary. The reusable version should handle the truncated input boundary conservatively and validate finite limits. The emitted function must work without imports or closed-over values, even after app packaging.

**Existing tests** — `apps/shell/e2e/preview-status.test.mjs:44-50` directly checks every ASCII control, Unicode preservation and labeled secret redaction. Move that case to Jini along with a fresh-context check of the emitted function. Keep the synthetic Expo URL and live-preview checks at `:52-66,129-205` and the settled-run error check in `apps/shell/e2e/main-chat-inspection.test.mjs:131-182`. `apps/shell/e2e/web-preview-runtime.test.mjs:97-119` checks scoped, redacted console output. Keep Jini's existing credential-shape tests under `packages/diagnostics/src/core/__tests__/secrets-only.shapes.test.ts:14-44`.

**Jenzi deletes afterwards** — Delete `preview-errors.mjs:7-21` and switch the injected argument at `:121` to Jini's `functionSource`. Export the direct callable as `redactPreviewMessage` with both masks enabled. Keep the three calls in `api.ts` and one each in `project-tools.ts` and `chat-inspection.ts`, including their distinct pre-redaction steps. Move the direct import/assertions in `apps/shell/e2e/preview-status.test.mjs:4,44-50` with the helper. Preserve script delivery at `apps/shell/server/composition/slices/preview.ts:14,40,59`.

**Dependencies** — The current function has no imports and runs in Node or browser. `preview-errors.mjs:1` imports `previewSnapshot` for the reporter only. Jini's full `diagnostics/src/core/secrets-only.ts` imports core redaction patterns and `js-tokens`. The emitted callable needs only its embedded strict rules and standard string/regex operations.

## 8. Stack frame coordinates without source locations (new)

**Source** — `apps/shell/src/shared/preview-errors.mjs:23-39,47,84,98,105,122` and `apps/shell/server/api.ts:24,529`. Checked Jini `packages/diagnostics/src`, `packages/core/src` and their installed exports. The diagnostics entries mask text and collect page evidence. The checked source has no bounded stack-to-coordinates helper.

**Current API**

```ts
declare function previewStack(value: unknown): string | undefined;
```

**Proposed Jini API** — Add alongside serializable diagnostics redaction. Keep only numeric coordinates and caller-defined labels. Pass fixed defaults and safe filename-label mappings as serializable data, and emit a callable that uses the same parsing as the direct call.

```ts
type StackCoordinatesPolicy = {
  readonly fallbackLabel: string;
  readonly labels?: readonly { readonly filenamePattern: string; readonly label: string }[];
  readonly maxInputChars?: number;
  readonly maxFrames?: number;
};
declare function createStackCoordinatesFormatter(policy: StackCoordinatesPolicy): {
  readonly format: (value: unknown) => string | undefined;
  readonly functionSource: string;
};
```

**Stays in Jenzi** — Supply the case-sensitive suffix pattern `\bindex(?:-[\w-]{1,32})?\.js:\d+:\d+\)?\s*$` against the whole row with the label `index.js`. Use `preview` for other frames and location-only errors. Keep the 1,024-character server ingress limit, preview event, repair and display wiring in Jenzi.

**Edge cases** — The current function checks the first 8,192 UTF-16 code units, reads only trailing line and column pairs of one to eight digits, emits up to eight LF-separated frames and returns `undefined` when none match or the value is not a string. The pair must follow a colon and may end in `)` and whitespace. Zero and leading zeros survive. Each output line is `at <label>:<line>:<column>`. No original message, URL, query string or directory is copied. Coordinate output is diagnostic context and may be supplied by the page. Keep labels trusted and single-line. Preserve browser and Node output parity.

**Existing tests** — `apps/shell/e2e/web-preview-runtime.test.mjs:62-95` asserts numeric stack coordinates on render, click and rejection reports at `:73,92` and checks for private data. It exempts CSP reports from the coordinate assertion. Keep this integration, the live reporter in `preview-status.test.mjs:129-205` and runtime repair/Undo in `preview-repair.test.mjs:166-196` under the same directory. Add direct and serialized Jini cases for exact labels, truncation, malformed input, digit and frame limits, and discarded arbitrary stack text.

**Jenzi deletes afterwards** — Remove the parser at `preview-errors.mjs:23-39`. Export the configured `format` as `previewStack` for `:47` and `apps/shell/server/api.ts:24,529`. Replace `previewStack.toString()` at `:122` with `functionSource`. Keep the stack and location call sites at `:84,98,105`.

**Dependencies** — String and regex operations only. The stack projection and generated function work in Node and browser.

## Jini gaps found during swaps

The [swap report](jini-swaps-1218-report.md) stopped at these six boundaries. Each current signature below uses the installed declaration, with the corresponding Jini source cited. Each proposal is additive.

### 1. CDP probe

**Jenzi** — `apps/shell/desktop.mjs:75-90,204-206,251` calls `confirmCdp` with the loopback URL and Electron’s DevTools target ID. GET `/json/list` immediately, refuse redirects, allow 500 ms per attempt including JSON, then sleep 100 ms after each miss. Start another attempt only before the three-second deadline. Require a successful HTTP response with an array containing an exact `target?.id === targetId` match. Retry wrong listeners, transport and parse failures. Keep the port guidance and retry loop in Jenzi.

**Current** — `@jini-ai/platform/net`, `packages/platform/src/net/local-http-probe.ts:14-37`. One request, HTTP 200 only, response drained without inspecting it. Preserve loopback and TLS checks.

```ts
declare function probeLoopbackHttp({ url }: { url: string },
  { certificate, servername, timeoutMs }?: {
    certificate?: string | Buffer | undefined; servername?: string | undefined; timeoutMs?: number;
  }): Promise<boolean>;
```

**Proposed** — Add a JSON overload. In this mode accept 2xx only, return false for a miss, invalid JSON or timeout, and keep the target predicate in Jenzi. Keep the existing status-only call unchanged.

```ts
declare function probeLoopbackHttp(input: { url: string; acceptJson: (body: unknown) => boolean },
  options?: { certificate?: string | Buffer | undefined; servername?: string | undefined; timeoutMs?: number }): Promise<boolean>;
```

### 2. Binary body readers

**Jenzi** — `features/design/src/server/assets.ts:10-21,59,86`, `captures.ts:72-78` and `preview-shots.ts:66-85` in the same directory take `Pick<Readable, 'iterator'>`. This includes local `Readable.from` inputs. Allow exactly 8 MiB for assets and preview shots and 12 MiB for capture JSON (`features/design/src/contract.ts:28-31`). Count actual bytes, return a Buffer and map excess to `invalid('The payload is too large.')`. Propagate read failures to the existing handlers. Keep preview job error handling local.

`apps/shell/server/composition/slices/speech.ts:38-65` accepts up to `maxPcm + 256` (5,120,256 bytes with `features/voice-input/src/index.ts:3-5`). Resume the request and return 413 on body overflow. Read/parse errors map to 400. Keep PCM checks and recognition local. HTTP entry points are `apps/shell/server/api.ts:977,1037,1047,1059-1067`. Leave the generic JSON router alone.

**Current** — `@jini-ai/core/contracts/server` (`packages/core/src/contracts/server/request-body.ts:29-65`) cancels a Web reader on streamed overflow. Adapting the Node request that way risks destroying the socket before the refusal. `@jini-ai/http-kit/node-bridge` (`packages/http-kit/src/node-body.ts:4-14,26-62`) already uses `iterator({ destroyOnReturn: false })`, reads headers and checks `incoming.complete`. Speech can use it today with host error mapping. A local stream lacks those HTTP fields.

```ts
declare function readBodyBytes({ request }: { readonly request: Request },
  { maxBytes }?: { readonly maxBytes?: number }): Promise<Result<Uint8Array>>;
declare function readBoundedBody({ incoming }: { readonly incoming: IncomingMessage },
  { maxBytes, contentTypes }: BoundedBodyOptions): Promise<BoundedBodyResult>;
```

**Proposed** — Expose the Node collector separately in `http-kit/node-bridge`. Preserve the socket on early return. Return overflow explicitly and propagate iterator failures. Keep HTTP-specific checks in the existing wrapper. Design can replace its loop and convert successful bytes to Buffer.

```ts
declare function readBoundedStream(input: { readonly stream: Pick<Readable, 'iterator'> },
  options: { readonly maxBytes: number }): Promise<
    | { readonly ok: true; readonly bytes: Uint8Array<ArrayBuffer> }
    | { readonly ok: false; readonly reason: 'too-large' }
  >;
```

### 3. Store-publishing approval

**Jenzi** — `features/store-publishing/src/server/approval.ts:13-43` snapshots the plan with `structuredClone` and starts 90,000 ms at preparation. Only the card leaves the host. Spend the first claim before checking denial, `now() >= expires` or deep inequality. A successful claim returns the stored plan and the card’s plan ID as request ID. In `features/store-publishing/src/server/index.ts:68-77` the host releases the lock to ask, discards a declined offer before calling claim and refreshes the plan under lock on confirmation. Direct denial, replay, mutation, equality and exact expiry are exercised in `features/store-publishing/src/__tests__/approval.test.ts:20-45`.

**Current** — `@jini-ai/core/gated-mutations`, `packages/core/src/gated-mutations/gateway.ts:149-227` and `token.ts:65-79,108-115`. Confirmation starts the token TTL. Execution reauthorizes, resolves identity and checks scope and plan before redemption. The memory store accepts the expiry instant and leaves a failed expired redemption unspent.

```ts
declare function confirm(required: {
  deps: GatewayDeps; principalId: string; principalKind: PrincipalKind;
  hooks: GatedMutationHooks<unknown, unknown>; planId: string; planHash: string; signal?: AbortSignal;
}, _optional?: Record<string, never>): Promise<ConfirmationTokenRecord>;
declare function execute<TResult>(required: {
  deps: GatewayDeps; principalId: string; principalKind: PrincipalKind;
  hooks: GatedMutationHooks<unknown, TResult>; confirmationToken: string; signal?: AbortSignal;
}, _optional?: Record<string, never>): Promise<TResult>;
declare function redeemToken(required: { store: TokenStorePort; token: string; now: string }): Promise<ConfirmationTokenRecord>;
// InMemoryTokenStore method
interface InMemoryTokenStore {
  tryRedeem(required: { token: string; now: string }): Promise<{ redeemed: boolean; record: ConfirmationTokenRecord | null }>;
}
```

**Proposed** — Add a private, synchronous, single-use claim helper alongside the gateway. Clone at creation, use exclusive expiry and consume on every attempt. Jenzi supplies `isDeepStrictEqual`, card, UUID, locking and dispatch. Leave gateway authorization and token semantics intact.

```ts
declare function createSingleUseClaim<T>(input: {
  plan: T; ttlMs: number; equals: (current: T, stored: T) => boolean;
}, options?: { now?: () => number }): {
  claim(current: T, decision: 'confirm' | 'deny'):
    | { ok: true; plan: T }
    | { ok: false; reason: 'consumed' | 'denied' | 'expired' | 'changed' };
};
```

### 4. Android command wrappers

**Jenzi** — `apps/shell/server/android-driver.ts:9,15-21,48-63,131,143-146` and `features/preview/src/server/phone-usb.ts:5-13,31-36,46-54` require raw PNG stdout, including all leading and trailing bytes. Use direct argv, abort signal, `SIGKILL` and `maxBuffer: 4_000_000`. Both pass only PATH, HOME and ANDROID_USER_HOME, with ANDROID_HOME and JAVA_HOME added by the driver. USB uses 3,000 ms. The driver uses 5,000 ms for adb and 20,000 ms for Maestro. Preserve the driver’s ENOENT distinction, USB’s generic failure and the host’s focus, device, PNG and error checks.

**Current** — `@jini-ai/platform/shell`, `packages/platform/src/shell.ts:19-25,37-53`. Even with buffer encoding, the wrapper applies `String(...).trim()` to both streams. It reports callback failures in the result.

```ts
type BufferedCommandResult = {
  code: string | number | null | undefined; error: Error | null; ok: boolean; stderr: string; stdout: string;
};
declare function execFileBuffered(command: string, args: readonly string[], opts?: ExecFileOptions): Promise<BufferedCommandResult>;
```

**Proposed** — Add a byte-returning sibling, force buffer encoding internally and preserve the original error and code. Each host adapter maps failed results before returning stdout. No raw output goes into user errors.

```ts
declare function execFileBytes(command: string, args: readonly string[], opts?: Omit<ExecFileOptions, 'encoding'>):
  Promise<Omit<BufferedCommandResult, 'stdout' | 'stderr'> & { stdout: Buffer; stderr: Buffer }>;
```

### 5. Turn receipts and undo

**Jenzi** — `apps/shell/server/turn-changes.ts:96-110,285-306`, `apps/shell/src/shared/reverse-changes.ts:1-16` and `apps/shell/server/projects.ts:654-660`. Reject unavailable or untracked turns. Compare every current value with the recorded after-value, treating a missing workspace file as null. Any divergence or interleaving blocks the entire batch. Only then ask for the sorted unverified paths. Diff consumes a bound offer and chat asks then retries against the same path list (`apps/shell/server/project-tools.ts:372-388,574-588,981-999`). Recheck on retry. Restore non-null before-values under the expected revision. Return created paths in `needsDelete`, leaving files in place for separate authorization. Mark the turn undone even for a deletion-only result. The separate deletion and denial are covered by `apps/shell/e2e/workspace-undo.test.mjs:61-87,131-144`.

**Current** — `@jini-ai/vibecoding/core`, `packages/vibecoding/src/core/turn-change-receipts.ts:1-29,58-101`. Missing map keys are unknown. Unverified always conflicts, and apply receives the complete inverse including deletions.

```ts
declare function createTurnChangeReceipt(
  { turnId, changes }: { readonly turnId: string; readonly changes: readonly TurnContentChange[] },
  { untrackedChanges }?: { readonly untrackedChanges?: true }): TurnChangeReceipt;
type ReplayOptions = { readonly signal?: AbortSignal };
type ContentWrite = Pick<TurnContentChange, 'id' | 'before' | 'after'>;
interface TurnChangeUndoPort {
  read(input: { readonly ids: readonly string[] }, options?: ReplayOptions): Promise<ReadonlyMap<string, string | null>>;
  apply(input: { readonly changes: readonly ContentWrite[] }, options?: ReplayOptions): Promise<{ readonly conflicts: readonly string[] }>;
}
declare function undoTurnChangeReceipt(
  { receipt, port }: { readonly receipt: TurnChangeReceipt; readonly port: TurnChangeUndoPort },
  options?: ReplayOptions): Promise<TurnChangeUndoResult>;
```

**Proposed** — Add a pure planner. Pass explicit nulls for confirmed absence. Return no writes for conflicts, untracked evidence or a missing/mismatched approval. Never clear receipt flags. Keep owner authorization, conditional application, journal locking and marking undone in Jenzi. The plan makes no claim that a deletion occurred. Replace `turn-changes.ts:295-302` and remove its import at `:9`. Keep the generic reverse helper for Design (`apps/shell/server/composition/slices/trash.ts:7,13`, `features/design/src/server/tools.ts:418`).

```ts
declare function planTurnUndo(input: {
  receipt: TurnChangeReceipt; current: ReadonlyMap<string, string | null>;
}, options?: { approvedUnverifiedIds?: readonly string[] }):
  | { status: 'blocked'; conflicts: readonly string[]; untrackedChanges?: true }
  | { status: 'confirmation-required'; ids: readonly string[] }
  | { status: 'ready'; writes: readonly { id: string; before: string | null; after: string }[]; needsDelete: readonly string[] };
```

### 6. App Trash registry

**Jenzi** — `features/trash/src/server/index.ts:12-25,38-94,104-130,144-154` and `record.ts:3-9` in that directory. Under the profile lock outside the checkout, enter `withAppRemoval` (`apps/shell/server/projects.ts:662-685`), reject a symlink marker, atomically write `.jenzi-trash.json` as `{ row, platform }`, check cancellation and rename into `.trash-apps/<row.id>`. The trash UUID differs from the original `row.entityId`. Preserve title, type, `by` (owner or agent), ISO `trashedAt` and platform. The marker can remain if rename fails.

Discover existing ID directories with regular marker files. Skip wrong directory IDs, wrong entity types and invalid entity IDs. JSON parse errors propagate. Restore by original entity ID only if the destination is absent, otherwise report `version-changed`. Purge by trash ID under permanent removal, clearing secrets before recursive removal. Keep locking, cancellation, preview cleanup, Design rows, ordering and DTOs in Jenzi.

**Current** — `@jini-ai/platform/fs`, `packages/platform/src/fs/directory-registry.ts:3-14,70-81` and `verified-directory-move.ts:48-52,65-90`. The catalog has a fixed record and separate durable file. Verified relocation calls a synchronous commit after moving. Neither reads existing colocated markers.

```ts
interface DirectoryRecord {
  id: string; name: string; path: string; createdBy: string; lastOpened: string | null;
}
declare function createDirectoryRegistry({ file, canonicalPath }: {
  file: Pick<DurableJsonFile, 'read' | 'write' | 'withLock'>;
  canonicalPath: (required: { path: string }) => string;
}, { discard, reportDiscarded }?: {
  discard?: (required: { entry: DirectoryRecord }) => boolean;
  reportDiscarded?: (required: { entries: DirectoryRecord[] }) => void;
}): DirectoryRegistry;
declare function moveDirectoryVerified(
  { from, to, commit }: { from: string; to: string; commit: () => void },
  options?: MoveDirectoryOptions): void;
```

**Proposed** — Add an async marker-backed directory helper. Validate single path components, skip symlink directories and non-file markers, and let the host decode and check IDs. Run the write and rename inside Jenzi’s existing async gate. Keep same-filesystem rename semantics and the on-disk format. No second catalog or migration is needed.

```ts
declare function createMarkedDirectoryStore<T>(input: {
  root: string; marker: string; isId: (value: string) => boolean;
  decode: (value: unknown, directoryId: string) => T | undefined;
}): {
  list(): Promise<readonly { id: string; directory: string; metadata: T }[]>;
  moveIn(input: { from: string; id: string; metadata: T; signal: AbortSignal }): Promise<void>;
  restore(input: { id: string; to: string; signal: AbortSignal }): Promise<'restored' | 'occupied'>;
};
```

The Jini API designer should resolve vault ID compatibility and review the proposed contracts before implementation. Key risks are lost incident metadata, incorrect turn attribution, premature deletion and differences between browser and server sanitization.

## Astra review (gpt-6.3-astra, 12-18)

- Pinned the local sources, installed versions and feature refs so unreleased APIs are clear.
- Corrected log limits, failure handling and retention to preserve incident history.
- Separated turn checkpoints from Undo planning to retain provenance and owner decisions.
- Distinguished browser worker cleanup from host deadlines and reply validation.
- Flagged hyphenated provider IDs, singleton enforcement and the ledger fixture to prevent migration regressions.
- Clarified plugin admission, path checks and internal header generation to avoid duplicate host logic.
- Specified PNG and JPEG bounds and retained signature imports needed by data-URI fallback.
- Corrected preview call counts and stack coverage so extraction preserves both sanitization paths.
- Added the six stopped swaps with call sites, current signatures and minimal API proposals.
