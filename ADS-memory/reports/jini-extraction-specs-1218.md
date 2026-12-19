# Jini extraction specs from Jenzi (12-18)

Jenzi line numbers were checked at `9add5b810`. The branch advanced to `f874cded1` during the review with dependency changes only. Inputs were section 2 of `ADS-memory/reports/jini-capabilities-check-1218.md`, the source and tests below, and Jini's `CAPABILITIES.md`, package source and local refs. The Jini checkout was at `1b70860852`. The diagnostics and vault sections also account for newer work on `origin/feat/log-file-sink` and `origin/fix/app-gaps-1218`. Test coverage below comes from reading the test files.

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
type EmptyOptions = Record<string, never>;
interface ServerLogBuffer {
  append(input: ServerLogAppendInput): IncidentLogEntry;
  entries(): readonly IncidentLogEntry[];
  subscribe(required: { listener: (entry: ServerLogEntry) => void }, optional?: EmptyOptions): () => void;
}
interface CreateLogBufferRequired {
  readonly redact: (required: { text: string }, optional?: EmptyOptions) => string;
}
interface CreateLogBufferOptional {
  readonly metadata?: () => ServerLogMetadata;
  readonly maxEntries?: number;
  readonly maxBytes?: number;
  readonly maxMessageLength?: number;
  readonly now?: () => Date;
}
declare function createLogBuffer(required: CreateLogBufferRequired, optional?: CreateLogBufferOptional): ServerLogBuffer;
declare const DEFAULT_MAX_ENTRIES: 2000, DEFAULT_MAX_BYTES: 2000000, DEFAULT_MAX_MESSAGE_LENGTH: 8000;
interface LogFileFsPort {
  appendFile(required: { filePath: string; data: string }, optional?: EmptyOptions): void;
  size(required: { filePath: string }, optional?: EmptyOptions): number | null;
  rename(required: { from: string; to: string }, optional?: EmptyOptions): void;
  mkdirp(required: { dir: string }, optional?: EmptyOptions): void;
  readTail(required: { filePath: string; maxBytes: number }, optional?: EmptyOptions): string | null;
}
declare const nodeLogFileFs: LogFileFsPort;
interface LogFileSink {
  write(required: { entry: ServerLogEntry }, optional?: EmptyOptions): void;
  isHealthy(): boolean;
}
declare function createRotatingLogFileSink(required: { filePath: string }, optional?: { maxBytes?: number; fs?: LogFileFsPort }): LogFileSink;
declare function readLogFileTail(required: { filePath: string }, optional?: { maxBytes?: number; maxEntries?: number; fs?: LogFileFsPort }): ServerLogEntry[] | null;
```

**Proposed Jini API** — Extend `@jini-ai/diagnostics/log-file` from `7326af77e`, `6b48334f0` and `a3642d0ee`. Keep its existing console path. Add structured append, subscription and typed JSONL tail so Jenzi can use the same storage engine for incidents. The branch's `LogEntry` currently carries `seq`, `at`, `level`, `source` and `message`. Its direct sink reconstructs that shape and its tail returns raw `string[]`. Jenzi needs its metadata to round-trip at the existing top-level JSON keys. File and buffer admission must redact message and allowed text fields before retaining them. The host supplies a metadata decoder that selects known fields and types. Jini reserves the base fields and defaults to its diagnostics redactor.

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

**Stays in Jenzi** — `observability/incidents.jsonl`, incident-only capture, app and revision filters, release and trace context, metadata decoding for Jenzi's incident fields, and the incident-ID merge of disk and memory on write failure. Select two files total and preserve existing `.1` files. Keep the file out of console capture.

**Edge cases** — The current ring drops oldest first, clamps caps to at least one, and keeps one entry even if it alone exceeds the message budget. Its budget measures UTF-16 message length after redaction and truncation. The snapshot copies the array and listeners run synchronously, with listener exceptions swallowed. Jini's branch budgets serialized UTF-8, freezes entries and drops oversize records whole. Keep its stricter byte bound and add the per-message cap before record admission. Jenzi lazily stats the file, writes synchronously with mode `0600` on creation, and disables a broken sink for its lifetime. Use one writer per path. The current tail spends its byte budget on the active file first, skips malformed JSON and reads archive entries first in the result. Absence of both files gives `null`. Concurrent rotation can change what the reader sees. Preserve the total byte bound and tolerate partial or missing lines. Handle an explicit zero entry limit as an empty tail, since Jenzi's `slice(-0)` currently returns everything.

**Existing tests** — `apps/shell/e2e/observability.test.mjs:57-106` covers restart, rotation, private mode and sink failure. Keep the shell integration and move the underlying rotation and failure cases into Jini's existing `packages/diagnostics/src/__tests__/log-file.test.ts`. That file already covers retention, torn writes, UTF-8 boundaries, oversize records and direct-sink redaction. `packages/diagnostics/src/__tests__/log-buffer.test.ts` already covers wraparound, byte limits and redaction. Add structured metadata round-trip, subscription and the byte-bounded typed tail there. Keep `apps/shell/e2e/observability-agent.test.mjs:56-96` and `apps/shell/e2e/observability-generated.test.mjs:88-163` for app scoping and the incident producer.

**Jenzi deletes afterwards** — Delete `log-buffer.ts:1-127` and `log-file.ts:1-152` under `features/observability/src/server`, and the exports in `features/observability/src/server/index.ts:2-3`. Switch `apps/shell/server/composition/observability.ts:15,29-33,94-103` to the Jini structured API. Define the incident-specific fields at that host boundary.

**Dependencies** — The current ring has only core contract type imports and works in either runtime. The file implementation uses Node `fs`, `path` and `Buffer`. The existing Jini ring uses `node:buffer` and diagnostics redaction, so the proposed `log-file` entry is Node-only.

## 2. Capture bounded source changes during an AI turn

**Source** — `apps/shell/server/turn-changes.ts:11-49,81-92,112-283`. `apps/shell/src/shared/contracts.ts:25,59-76` defines the snapshot and diff. `apps/shell/server/projects.ts:19-51,152-173,214-286,641-652,706-711` supplies the file policy, initial and final revisioned reads and the synchronous listing used at completion.

**Current capture API** — The returned object also exposes `list` and `undo`. Both are outside this capture seam.

```ts
type Files = Record<string, string>;
type NativeToolEvent =
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; toolUseId: string; isError?: boolean };
declare function createTurnChanges(location: (id: string) => string, maxTreeBytes: number): {
  begin(id: string, source: WorkspaceSource, cwd: string, listSource: () => string[], sourceLimit: (path: string) => number | undefined, previewRepair?: true): {
    turnId: string; observeNativeTool(event: NativeToolEvent): void;
  };
  committed(id: string, before: Files, result: WorkspaceSource, actor?: string): void;
  finish(id: string, turnId: string, read: () => Promise<WorkspaceSource>): Promise<(WorkspaceSource & { untrackedNativeEdit?: true }) | undefined>;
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
  checkpoint(input: { source: TurnTreeRevision; canAttributeNativeWrites: boolean }): void;
  committed(input: { before: TurnTree; after: TurnTreeRevision; changes: readonly TurnContentChange[]; attributed: boolean; canAttributeNativeWrites: boolean }): void;
  finish(input: { source: TurnTreeRevision; canAttributeNativeWrites: boolean }): TurnChangeReceipt;
  hasUnresolvedNativeWrites(): boolean;
}
declare function createTurnChangeCapture(input: { turnId: string; initial: TurnTreeRevision }): TurnChangeCapture;
```

**Stays in Jenzi** — `files/` location, layout inclusion and naming rules, ignored directories, the 400-file and depth-32 limits, the 64,000-byte per-file default, 416,000-byte root lockfile exception and 3,424,000-byte tree cap. Keep provider event interpretation (`turn-changes.ts:51-79,141-183`), the active turns grouped by app, pending shell count, write coordination, repair flags, journal path and version, Undo confirmation policy and preview refreshes. Pass proposed receipt IDs through the existing `path` field and map `untrackedChanges` to `untrackedNativeEdit` for the journal and UI.

**Edge cases** — The start call receives the initial tree. Finish waits for an in-process save, rereads the revisioned tree and skips older generation checkpoints. A synchronous receipt read checks realpath, regular-file status, byte size, actual bytes read and timestamps, and requires valid UTF-8. Zero-length files count as present. Missing, changed, aliased, non-regular or oversize input makes the shell snapshot incomplete as a whole. Count UTF-8 bytes across the selected tree. Individual named receipts have their per-file cap, while whole checkpoints also have the total cap. Normalize separators and preserve Windows path comparison policy. A completed shell tool can write even on error. Path-only receipts and fallback diffs carry unverified evidence. Compare receipt bytes with disk before attributing them, track competing saves as interleaved, and keep confirmation behavior in the host. On a failed final read, Jenzi may persist an untracked marker and always removes the active turn. The current `undoTurnChangeReceipt` treats unverified changes as conflicts, so capture adoption can land while Jenzi still uses its confirmation-aware adapter.

**Existing tests** — `apps/shell/e2e/linked-web-face.test.mjs:57-148` covers per-file limits, exact and overflowing tree budgets with multibyte text, and history recovery from snapshots. Port the generic byte and incomplete-capture cases and retain the root-lock integration. `apps/shell/e2e/workspace-undo-native-receipt.test.mjs`, `workspace-undo-native-owner.test.mjs`, `workspace-undo-unverified.test.mjs` and `workspace-undo.test.mjs` under `apps/shell/e2e/` cover native receipts, late owner saves, pathless or shell writes, approval and interleaved edits. Port their generic attribution cases to the existing Jini `packages/vibecoding/src/core/__tests__/turn-change-receipts.test.ts` or companion capture tests. Keep the engine adapters, journal and confirmation flows in the shell tests.

**Jenzi deletes afterwards** — Replace `apps/shell/server/turn-changes.ts:24,27-49,81-91,122-140,186-218,228-233,245-268` with calls to the capture APIs, and use the Jini file reader at `173-175`. Replace the duplicate capture fields at `17-21,114-117` with the Jini capture handle, route evidence writes in `159-180` through it, and use its unresolved state at `269-282`. Replace the local diff body in `apps/shell/src/shared/contracts.ts:67-71` with a `diffTurnTrees` adapter mapping `id` to `path`. Keep the `changedFiles` wrapper for `apps/shell/src/features/workspace/hooks.ts:4,133-139`, which calculates UI changes between revisions. Keep the `projects.ts:145,567,627,641-652,706-711` host call sites and route them through the adapter. Chat continues to enter through `apps/shell/server/composition/slices/chat.ts:78-79` and `features/chat/src/server/agent.ts:545-591,672,710`.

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

**Stays in Jenzi** — Saved entry validation, import-free esbuild invocation, loopback/LAN selection and approval, HTTP path capability and session/lease routing, HTTP timeouts, window identity, stop on leave, and the panel and error copy. See `apps/shell/server/local-server-entry.ts:25-73`, `local-server.ts`, `local-server-http.ts` and `apps/shell/server/api.ts:1135-1147`. Only normalized request data enters the sandbox.

**Edge cases** — The hidden iframe permits scripts and omits same-origin permission. Its nonce and CSP restrict loading and outbound connections. Handler source passes as message data, and the worker hides `importScripts`, `Worker` and `SharedWorker`. A readiness signal gates the frame relay, with one reply port per request. Duplicate pending IDs are ignored. Only GET/POST data enters the synthetic `Request`, with credentials omitted. Missing handler, startup errors or bad replies fail the host session. Replies must be text with an integer 200–599 status outside the redirect range. JSON is the only preserved MIME, with plain text as fallback. Both worker and host cap replies at 65,536 UTF-8 bytes. The worker currently buffers the full text before measuring. Close ports and remove the frame on disposal, revoke the blob URL on both success and failure, and preserve the host's request deadlines. The current worker API has no CPU or memory budget of its own.

**Existing tests** — `apps/shell/e2e/local-app-server.test.mjs:91-132` exercises the saved handler, isolation and shutdown on Stop or disconnect. Move the generic browser isolation and request/reply assertions to Jini browser coverage. Keep the full room integration and `:133-177` in Jenzi for listener lifecycle, invalid commands and LAN approval. The local Jini source exposes `@jini-ai/sandbox/node-worker` for Node workers. Its tests cover a different runtime.

**Jenzi deletes afterwards** — Delete `local-server-worker.ts:1-106`. Switch `local-server.hooks.ts:4,9,13,51-63` to the Jini worker and types. Update the bundle output binding in `apps/shell/server/local-server-entry.ts:29-34` to match Jini's contract.

**Dependencies** — Browser-only `Document`, `HTMLElement`, iframe sandbox and CSP, Web Crypto `randomUUID`, Blob URLs, Worker and MessageChannel, `TextEncoder`, `Request` and `Response`. The compiler, listener and lease implementation remain Node-side host dependencies.

## 4. Open provider IDs and vault-owned schema

**Source** — `features/ai-providers/src/credentials.ts:16-49,54-72,86-119`, `features/ai-providers/src/credentials-schema.sql:1-15`, and `features/ai-providers/src/settings.ts:79-109`.

**Current API**

```ts
declare function ensureCredentialSchema(db: DatabaseSync): void;
```

**Proposed Jini API** — Adopt the API already on Jini `d3d1e08c4`. `@jini-ai/db/secrets-vault` owns `SecretsVaultTable`, `SecretsVaultDatabase`, `SqlSecretsVaultRepo` and the migration data. Keep `provider: string | null` in the shared row type and preserve each host's scope policy. Run from the existing kernel, before opening the repo.

```ts
declare const secretsVaultMigrations: readonly MigrationStep<KyselyKernel<unknown>>[];
declare function runMigrations<DB>(kernel: KyselyKernel<DB>, steps: readonly MigrationStep<KyselyKernel<unknown>>[], options: MigrationOptions): Promise<MigrationReport>;
```

**Stays in Jenzi** — The `execution-settings.sqlite` location, WAL/busy timeout and kernel adapter, a dedicated vault migration ledger name, personal-execution owner scope, one credential per principal, keyring binding, masked status, and the chosen provider/endpoint pairing from `vendor.ts`. For fresh databases, preserve the one-slot rule with host-owned transactional enforcement or a host-scoped unique index. Jini's generic schema groups by provider and does not imply that rule across providers.

**Edge cases** — Today a fresh database gets the preset-derived CHECK. An exact current schema is a no-op. An older schema must match except for a prior provider list that is a subset of current presets, with no detected dependent schema object. An immediate transaction rechecks the schema, copies rows and rolls back on failure. Jini's migration recognizes inline SQLite provider checks and removes only that CHECK from a known legacy table, keeping Jenzi's other constraints, and recreates existing explicit indexes and triggers. It refuses a rebuild with inbound foreign keys. Use a dedicated ledger and the runner transaction. Copy the original IDs, scopes, provider, sealed columns, revision, hints, metadata and timestamps as-is. The existing sealed values and current keyring carry forward without opening or resealing rows. Keep the old and widened Jenzi fixtures. A fresh Jini vault also supports PostgreSQL. An incompatible host schema needs an explicit migration before adoption.

**Existing tests** — `apps/shell/e2e/ai-providers.test.mjs:271-350` patches a real sealed row into the old SQLite shape, restarts, opens the existing credential and saves and discovers newer presets while checking endpoint pairing. Move the exact legacy DDL and row-preservation fixture into Jini's `packages/db/src/secrets-vault/__tests__/migration.test.ts`, which already tests byte-preserving provider-check removal and refusal of inbound dependencies. Keep the provider, restart and non-disclosure assertions in Jenzi. Change the shell fixture to install the old DDL explicitly, since regenerating it by replacing a CHECK in the new schema will fail. Keep `apps/shell/e2e/ai-providers.test.mjs:352-466` for saved credential discovery, masking, restart and disconnect.

**Jenzi deletes afterwards** — Delete `credentials.ts:16-49`, its schema-only imports at `:2,5`, and `presets` from `:11`. Delete `credentials-schema.sql:1-15`. Update `features/ai-providers/src/settings.ts:14-15,102-105` to create the kernel, await the Jini migration and then bind credentials. Update the legacy setup in the E2E test at `:288-299`.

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
  Exclude<ServeResult, { ok: false }> | { readonly ok: false; readonly reason: 'not-found' | 'not-declared' }
>;
```

**Proposed Jini API** — Expose the header's three seams in `@jini-ai/agent-plugins/admin-surfaces`. Use a Node subpath for the realpath reader. Reuse `readAdminSurfaceFile` and `adminSurfaceFileHeaders` for declaration and response headers. The checked-out Jini also has a bundled-package trust gate and page-read capability in `packages/agent-plugins/src/lifecycle/trusted-plugin-files.ts:73-81,108-124`. Preserve that trust path and let hosts explicitly supply admission for their own installed UI surfaces.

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

**Edge cases** — Admission needs both the host enable check and an enabled registry row. Refuse an undeclared path before I/O. The Node reader permits a physical parent path, rejects a replaced package root, and checks that the resolved file is strictly within the root using the platform separator. Missing files, directory components, link loops, directories returned as files and containment refusals map to `not-found`. Unexpected I/O failures propagate. The current check and read are separate filesystem operations, and admission is a point-in-time check. Carry those limitations into the contract. Use the trusted installed root or an explicit host reader for non-disk registries.

**Existing tests** — `features/plugins/src/__tests__/surfaces.test.ts:16-65` covers disabled and enabled listing, strict headers, undeclared paths, missing assets and out-of-root links. Move the admission, contained-read and header assertions into Jini `packages/agent-plugins/src/admin-surfaces/__tests__/`, alongside `admin-surfaces.security.test.ts`. Keep the plugin host integration and `surfaces.test.ts:66-79` action/frame assertions. `features/plugins/src/__tests__/folder.test.ts:30-38` covers a related install-time link refusal and stays with the installer.

**Jenzi deletes afterwards** — Delete `features/plugins/src/admin-surfaces-jini078.ts:1-45`. Replace the import plus calls at `features/plugins/src/surfaces.ts:12,30-31,35-47` with Jini admission and serving calls. Bind the existing root and fallback reader there. `surfaceOf` still serves actions and bootstrap at `:49-59`.

**Dependencies** — Node `fs/promises` and `path` for the current reader, core `pathContains`, Jini admin-surface descriptor and header logic, and the Jenzi service type. Admission and declared-file composition can run in either runtime through injected ports. The concrete path reader is Node-only.

## 6. PNG and JPEG header dimensions

**Source** — `features/design/src/server/assets.ts:5,23-50,58-60,75-86`, `features/design/src/contract.ts:18-19,29`, `features/design/src/server/preview-shots.ts:6,77-85` and `features/design/src/server/captures.ts:4,83-90`.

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

**Edge cases** — PNG requires the full signature and enough bytes for a 13-byte IHDR first chunk, with unsigned big-endian dimensions. JPEG skips marker fill bytes and length-delimited segments, stops at Start of Scan or End of Image, and reads the first recognized Start of Frame with sufficient bytes. Return `undefined` for zero dimensions, malformed or short segments and unsupported formats. Bound all reads to the view. The result reports header dimensions. Pixel decoding, PNG CRC checks and full-file validation are outside this primitive.

**Existing tests** — `features/design/__tests__/image-add.test.ts:31-53` covers a real PNG, a PNG data-URI module and invalid paths or content. `features/design/__tests__/preview-shot.test.ts:51-86` covers regular screenshot acceptance and a wrong-sized phone PNG refusal. `apps/shell/e2e/design-recreate.test.mjs:17-89` exercises a PNG board reference and tiled PNG capture. Keep the product flows. Move the small PNG fixture and dimension assertion to Jini package tests and add standalone malformed/short PNG, JPEG marker, positive dimensions and subarray cases there. The inspected Jenzi tests exercise PNG. Jini's existing `packages/core/src/primitives/__tests__/image-signatures.test.ts` covers signature recognition.

**Jenzi deletes afterwards** — Delete the parser logic at `features/design/src/server/assets.ts:24-47` and replace it with a call to the Jini primitive plus the current invalid-image error. Keep `imageHeader` as a thin wrapper with the side limit at `:48`. The three callers at `assets.ts:60`, `preview-shots.ts:79` and `captures.ts:89` keep using that wrapper.

**Dependencies** — The current parser uses Node `Buffer`, core signature helpers and local `ImageMime`, `maxReferenceSide` and `invalid`. The proposed `Uint8Array`/`DataView` primitive works in either runtime.

## 7. Serializable redaction for browser diagnostics

**Source** — `apps/shell/src/shared/preview-errors.mjs:7-21,75-86,120-122`; server calls at `apps/shell/server/api.ts:524-552`, `apps/shell/server/project-tools.ts:44,869` and `apps/shell/server/chat-inspection.ts:6,116`.

**Current API**

```ts
declare function redactPreviewMessage(text: string, limit: number): string;
```

**Proposed Jini API** — Pair a serializable diagnostic redactor with `@jini-ai/diagnostics/redaction/secrets-only`. Derive the supported credential shapes and labels from the shared policy. Jini's regular `redactSecretShapes` takes `{ text: string; policy: RedactionPolicy }` and returns `{ readonly text: string; readonly redactions: number }`. Keep full server-side redaction at ingress. Expose self-contained function source and the matching direct callable for contexts where only a small script can be injected. Contract tests should compare their output on the same inputs. Generate a script-safe expression from trusted package code and options.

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

**Edge cases** — Today the function processes at most 4,096 UTF-16 code units, masks common URL and path forms, recognizes authorization headers, bearer tokens, common typed tokens and labeled secrets, replaces ASCII control characters with spaces, trims, then cuts to the caller's limit. It preserves non-ASCII text and non-ASCII control characters. It takes strings only. Host fallback handles an empty result. The existing helper is heuristic redaction and can lose context at a truncation boundary. The reusable version should handle the truncated input boundary conservatively and validate finite limits. The emitted function must work without imports or closed-over values, even after app packaging.

**Existing tests** — `apps/shell/e2e/preview-status.test.mjs:44-50` directly checks every ASCII control, Unicode preservation and labeled secret redaction. Move that case to Jini along with a fresh-context check of the emitted function. Keep the synthetic Expo URL and live-preview checks at `:52-66,129` onward and the settled-run error check in `apps/shell/e2e/main-chat-inspection.test.mjs:131` onward. Keep Jini's existing credential-shape tests under `packages/diagnostics/src/core/__tests__/secrets-only.*.test.ts`.

**Jenzi deletes afterwards** — Delete `preview-errors.mjs:7-21` and switch the injected argument at `:121` to Jini's `functionSource`. Use the direct callable at the three server call sites listed above, with the existing limits and location/control options. A local named binding can preserve `redactPreviewMessage` for those callers during the swap.

**Dependencies** — The current function has no imports and runs in Node or browser. `preview-errors.mjs:1` imports `previewSnapshot` for the reporter only. Jini's full `diagnostics/src/core/secrets-only.ts` imports core redaction patterns and `js-tokens`. The emitted callable needs only its embedded strict rules and standard string/regex operations.

## 8. Stack frame coordinates without source locations (new)

**Source** — `apps/shell/src/shared/preview-errors.mjs:23-39,47,84,98,105,122` and `apps/shell/server/api.ts:24,529`. Checked Jini `CAPABILITIES.md:672-686`, `packages/diagnostics/src`, `packages/core/src` and the same package trees on `8e72e62f2`. The diagnostics entries mask text and collect page evidence. The checked source has no bounded stack-to-coordinates helper.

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

**Stays in Jenzi** — Supply the trusted filename pattern for `index.js` and hashed entry chunks with the label `index.js`. Use `preview` for other frames and location-only errors. Keep the 1,024-character server ingress limit, preview event, repair and display wiring in Jenzi.

**Edge cases** — The current function checks the first 8,192 UTF-16 code units, reads only trailing line and column pairs of one to eight digits, emits up to eight LF-separated frames and returns `undefined` when none match or the value is not a string. Its output has no stack message, URL, query string, or original path. Coordinate output is diagnostic context and may be supplied by the page. Keep labels trusted and single-line. Preserve browser and Node output parity.

**Existing tests** — The reviewed Jenzi tests have no direct assertions on `previewStack` output. `apps/shell/e2e/preview-status.test.mjs:129` onward exercises the injected reporter and live runtime message. `apps/shell/e2e/preview-repair.test.mjs:166-196` exercises the render diagnostic and its Undo flow. Keep both in Jenzi. Add direct and serialized coverage in Jini for truncation, malformed input, coordinate limits, allowed labels and discarded arbitrary stack text.

**Jenzi deletes afterwards** — Remove the parser at `preview-errors.mjs:23-39`. Instantiate the Jini formatter with Jenzi's labels and use its `functionSource` at `:122` and `format` at `apps/shell/server/api.ts:529`.

**Dependencies** — String and regex operations only. The stack projection and generated function work in Node and browser.

The Jini API designer can merge these contracts with the other apps' specs. The main compatibility risks are incident metadata loss, attributing an incomplete or interleaved tree to a turn, relaxing Jenzi's one-credential rule on fresh installs, and drift between browser-injected and server sanitization.
