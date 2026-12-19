# Jini gap specs for Jenzi · 2026-12-19

Source baseline `97843f4b1fca9d922a7c284d89244c0aac906676`. Numbering follows the [job input](../codex-jobs/jini-gaps-skipped-1219-input.md) and the dispositions in [Jini #204](https://github.com/AINSEP/Jini/pull/204) and [#205](https://github.com/AINSEP/Jini/pull/205). The [E2 gap list](https://github.com/AINSEP/Jenzi/blob/27bcea6c51e3deb3af3a0e24669885bad9d30207/ADS-memory/reports/overnight-e-1219-report.md#jini-gaps-for-jini-98) also includes Node/local bounded bodies and binary stdout. Those have no skipped row in either PR and remain separate gaps. Prior findings were cross-checked against the [capabilities check](jini-capabilities-check-1218.md), [swaps](jini-swaps-1218-report.md), [inventory](hand-rolled-vs-jini-1217.md), [copies audit](jini-copies-audit-1216.md), and [extraction specs](jini-extraction-specs-1218.md).

Ten specs are ready for Jini review (A2, A4, A6–A8, B1, B4–B7). A3 is stopped on release evidence. B9 withdraws the request to take over a named Jenzi migration and records the actual bootstrap schema for a separate adoption request. All signatures are proposals. Each disposition is in the report commit. `tsrs` and `oxlint` were inapplicable to this Markdown-only change. No local tests ran and the test count is unchanged.

## A2 · Correlate renderer faults at ingress

**Replace** the transport in `apps/shell/src/app/browser-telemetry.ts:8–20` and the fixed fault tracker binding in `apps/shell/server/composition/observability-routes.ts:80–94`. Keep the renderer route-template filter at `browser-telemetry.ts:23–31` and Node admission at `observability-routes.ts:96–106`. Bind to the incident scope and ID issuer in `apps/shell/server/composition/observability.ts:34–55,71–93`.

```ts
type RendererFault = { type: 'error'; route: string };
type IngressReceipt = { ingressId: string; errorId: string };
declare function createRendererFaultRelay(options: {
  send(fault: RendererFault, options: { traceparent?: string; signal?: AbortSignal }): Promise<IngressReceipt | undefined>;
  currentTraceparent(): string | undefined;
}): { report(fault: RendererFault, signal?: AbortSignal): Promise<IngressReceipt | undefined> };
declare function acceptRendererFault(input: {
  fault: RendererFault; traceparent?: string;
}, ports: {
  isAllowedRoute(route: string): boolean;
  record(input: { route: string; remoteParent?: TraceIds }): Promise<IngressReceipt>;
}): Promise<IngressReceipt>;
```

**DECISION (security/protocol)** · Keep 204 with local-only correlation or return an asynchronous 202 JSON receipt on a versioned opt-in relay. Jenzi prefers the opt-in receipt with the current 204 path retained for legacy callers. A synchronous renderer reporter still reports an unavailable ID until a receipt arrives. Only the admitted server issues the ingress ID, server span and durable incident ID. The renderer's operation tracer supplies an optional bounded W3C parent hint for the current operation. Validate a single header after owner admission and rate limiting. Ignore malformed hints. Treat well-formed hints as untrusted links unless the host can match a live binding for that owner and window. Absent or invalid context starts a server trace. Accept only fixed fault type and an allowed route template in the body. Permit no baggage, raw URLs, message, stack, credential or app authority. Return a receipt only after the incident record is accepted with its ingress ID. End the ingress scope with the request and the renderer hint with its operation or window. No automatic POST retry. A later occurrence gets a new ID. Storage failure returns an error without a receipt.

**Acceptance · Admitted renderer faults get a server receipt.** Send two allowed same-origin faults, one with a live parent and one with an unrelated parent, then send an off-origin fault. The first local record carries the linked trace and the returned IDs, the second gets its own trace, and the off-origin request creates no incident and receives no receipt.

## A3 · Identify which agent-plugin replay pin can retire

**Stopped.** E2 calls the candidate “replayed agent plugins” and points to Jini's release-owner follow-up in `ignored-errors.md:40`. The only downstream agent-plugin release pin found is `@jini-ai/agent-plugins` **`0.7.24`**, for example at `features/agent-plugins/package.json:14`, `apps/shell/package.json:40`, and `pnpm-lock.yaml:1524,5706`. That exact package dependency is the evidence, with no basis to identify it as a replay-specific workaround. `package.json:20–39` and `pnpm-lock.yaml:7–31` declare no agent-plugin replay override. There is no tracked `.pnpmfile.cjs`. The two pnpm patches affect Chat Markdown headings and Vibecoding revision history, respectively. Jini's 0.7.24 changelog at the #204 head identifies a software-engineering guide version update and no agent-plugin replay fix. Jenzi's local replay loop in `apps/shell/server/chat-runs.ts:105–117` serves stored chat frames and supplies no evidence of an agent-plugin pin. There is no verified Jenzi code replacement.

Supply the Jini replay subsystem, export, fixing commit and first published version, plus the downstream manifest or patch entry that fix supersedes. Jenzi needs that release evidence before it can specify the runtime signature, replay identity, lifetime or retry semantics. Leave dependency resolution intact until then.

**Acceptance · Released replay fix supports upgrading without the documented workaround.** Starting from the upstream replay regression fixture and identified downstream lock, compare the old resolution with the first fixed release and regenerate the lock after removing only the identified workaround. The replay fixture preserves the upstream behavior and the resolved snapshot contains the fixed release without the retired workaround.

## A4 · Gate native CLI discovery by stage

**Replace** `features/chat/src/server/engine-inventory.ts:57–93,113–123,136–139` with options on `@jini-ai/agent-runtime` `detectAgentsStream`. Keep host rules in `engine-admission.ts:22–47,63–65,90–113` in the same directory and the bridge selection checks at `engine-inventory.ts:21–35`.

```ts
type DiscoveryStage = 'version' | 'help' | 'auth' | 'models';
interface NativeDiscoveryPolicy {
  admitAgent(input: { def: RuntimeAgentDef }): boolean;
  allowProbe(input: { def: RuntimeAgentDef; stage: DiscoveryStage }): boolean;
  missingVersion(input: { def: RuntimeAgentDef }): 'allow-invocable' | 'unavailable';
}
declare function detectAgentsStream(input: { agentIds?: readonly string[] },
  options: AgentDetectionModelOptions & { discoveryPolicy?: NativeDiscoveryPolicy }): AsyncIterable<DetectedAgent>;
```

**DECISION (security/protocol)** · Gate the entire registry scan or admit agents and then gate subprocesses individually. Jenzi prefers both levels. A disallowed OpenCode gets no launch resolution, version, help/capability, auth or model work and no cached row. Isolated OpenCode receives only its configured discovery roots after profile admission and ambient-config checks. Allowed engines with an unsupported chat bridge receive version-only discovery, except the existing full-CLI env-passthrough adapter can still discover capabilities, auth and models without being admitted to chat. Apply the stage gate before each actual subprocess, including probes spawned by adapter internals. Default policy preserves Jini's version-optional behavior. A resolved invocable wrapper rejecting or producing no version may be available with `version: null`; missing and non-executable launch failures remain unavailable. Abort remains an abort. Optional stage denial omits its result. Discovery grants no launch authority.

The host owns scan IDs and holds policy fixed for one scan. Filter cache reads and writes by the admission and stage policy and configured launch scope, or bypass cache when equivalence cannot be established. Force re-probes admitted stages only. Abort closes the scan and prevents late results from being published.

**Acceptance · Denied OpenCode never probes and a versionless wrapper remains available.** Seed a cached OpenCode result, scan an ordinary profile and use an admitted wrapper whose version command exits unsuccessfully but whose permitted model probe succeeds. Inspect subprocess calls and emitted rows. Expect no OpenCode calls or row, and the wrapper emits an available row with a null version and its model data. A second scan with the wrapper missing emits unavailable.

## A6 · Spend the store-publishing card on its first claim

**Replace** private snapshot and claim state in `features/store-publishing/src/server/approval.ts:23–41`. Keep card copy, the host lock and fresh plan read in `features/store-publishing/src/server/index.ts:68–77`. Extend `@jini-ai/agent-door` alongside `createApprovalRegistry` with a synchronous local handle. The registry can route answers to this handle when the host opts in.

```ts
declare function prepareDisplayClaim<T>(input: {
  plan: T; ttlMs: number; equals(current: T, stored: T): boolean;
}, ports: { newId(): string; now(): number }): {
  id: string; expiresAt: number;
  claim(input: { current: T; decision: 'confirm' | 'deny' }):
    | { ok: true; requestId: string; plan: T }
    | { ok: false; reason: 'consumed' | 'denied' | 'expired' | 'changed' };
  close(): void;
};
```

**DECISION (security/protocol)** · Rearm after a failed response or irrevocably spend once a bound answer reaches the claim. Jenzi prefers spend-on-first-claim. Reject malformed, unbound or unauthorized traffic before claim. The host mints the plan ID and owns the cloned plan, clock and one private handle per displayed card. Only the card and binding leave the host. Start the 90-second window when preparing the card for display. Under the execution lock, take the first claim synchronously before checking decision, strict `now >= expiresAt` or refreshed plan equality. Denial, expiry, plan change and downstream failure after acceptance burn the claim. Cancel, teardown and display failure close it. Host may repeat delivery of an unexpired card using its existing handle. A new authorization requires a fresh plan and ID. Transport retries cannot rerun the mutation.

**Acceptance · A failed approved operation cannot reuse its card.** At 89,999 ms claim the same current plan concurrently twice and make the winning downstream operation fail. Exactly one dispatch occurs and subsequent claims are consumed. On a separately prepared card, an otherwise valid claim at 90,000 ms is expired and consumes it.

## A7 · Preserve native evidence and keep deletion separately authorized

**Replace** native evidence capture and checkpoint bookkeeping in `apps/shell/server/turn-changes.ts:27–49,122–183,186–218,228–282` and inverse planning at `turn-changes.ts:285–306`. Keep host write CAS at `apps/shell/server/projects.ts:654–659`, the bound unverified-undo offer at `apps/shell/server/project-tools.ts:372–388,573–588,981–999`, and separate deletion at `project-tools.ts:203,1032–1038,1131–1133,1246–1250`. Capture enters from `features/chat/src/server/agent.ts:553–559,588–595`.

```ts
type NativeEvidence =
  | { kind: 'verified'; path: string; after: string | null }
  | { kind: 'unverified'; path: string; after: string | null }
  | { kind: 'untracked' };
type TurnTreeRevision = { files: Readonly<Record<string, string>>; generation: number };
declare function createNativeTurnCapture(input: { turnId: string; initial: TurnTreeRevision }): {
  observe(input: { toolUseId: string; evidence: readonly NativeEvidence[] }): void;
  checkpoint(input: { source: TurnTreeRevision; canAttribute: boolean; pendingShell: boolean }): void;
  finish(input: { source: TurnTreeRevision }): TurnChangeReceipt;
};
declare function planTurnUndo(input: {
  receipt: TurnChangeReceipt; current: ReadonlyMap<string, string | null>;
  approvedUnverifiedPaths?: readonly string[];
}): { status: 'blocked'; conflicts: readonly string[]; untracked?: true }
  | { status: 'confirm'; paths: readonly string[] }
  | { status: 'ready'; writes: readonly { path: string; before: string | null; after: string }[]; needsDelete: readonly string[] };
```

Use `@jini-ai/vibecoding/core` for receipt state and planning, with a Node bounded-capture port for immediate evidence reads. Jenzi issues the turn ID and scopes native runtime tool-use IDs to it. Pair a tool result to its pending event once, using the runtime event adapter. Named writes require explicit successful results and stable, regular, physically contained no-follow UTF-8 reads under host budgets. Path-only or ambiguous evidence stays unverified. A partial tree read yields no verified snapshot. Compare revisions at host-save and completion checkpoints, discard older generations, and mark competing edits interleaved. Attribute native writes only for a lone turn. Unmatched or unreadable evidence is untracked. Jenzi stores the journal with its existing lock, atomic write and latest-ten retention. Finish closes the capture even on final read failure and persists unresolved evidence as untracked where applicable. No automatic retry of a native write. Retry a read through the host's bounded revisioned reader.

**DECISION (security/protocol)** · Permit an inverse batch to delete or return deferred deletions. Jenzi prefers deferred deletion. Compare the entire recorded after-state, fail the batch on unknown or differing values, interleaving or untracked evidence, and require an exact bound owner confirmation for any unverified paths. Recheck all evidence on retry. Apply restores as one revision-checked batch under the journal lock and mark the receipt undone only after success, including a deletion-only plan. The host handles new files in `needsDelete` through a separate owner-approved, delete-capable operation bound to paths and revision. A failure after source write and before journal acknowledgement is reconciled against the current source before retry. Never infer deletion approval from an undo result.

**Acceptance · Undo restores edits while created files still require approval.** Record a verified modification and a created file in one turn, undo it, then deny the separate deletion card. The original modification is restored and the created file remains in `needsDelete` and on disk. Repeating undo cannot apply a second batch. An interleaved edit in a fresh fixture returns conflicts with neither file modified.

## A8 · Preserve the slug index and colocated app Trash markers

**Replace** alias persistence in `features/apps/src/server/index.ts:48–81` and marker-backed app movement and discovery in `features/trash/src/server/index.ts:50–94`. Keep app metadata and face rehydration and publication in `features/apps/src/server/index.ts:89–151`, and host removal gating in `apps/shell/server/projects.ts:662–685`.

```ts
type AppTrashMarker = {
  row: { id: string; entityId: string; entityType: 'App'; title: string; by: 'owner' | 'agent'; trashedAt: string };
  platform: string;
};
declare function openDirectoryAliasIndex(input: { file: string; isId(id: string): boolean }): {
  read(): Promise<Readonly<Record<string, string>>>;
  reserve(entries: readonly { id: string; base: string }[]): Promise<Readonly<Record<string, string>>>;
};
declare function createMarkedDirectoryStore<T>(input: {
  liveRoot: string; holdingRoot: string; marker: string; decode(value: unknown, directoryId: string): T | undefined;
}): {
  list(): Promise<readonly { id: string; metadata: T }[]>;
  moveIn(input: { entityId: string; id: string; metadata: T; signal: AbortSignal;
    withCommit(commit: () => Promise<void>): Promise<void> }): Promise<'moved' | 'already-moved'>;
  restore(input: { id: string; entityId: string; signal: AbortSignal }): Promise<'restored' | 'occupied' | 'missing'>;
};
```

Use `@jini-ai/platform/fs` for the alias and verified filesystem operations, or compose the latter in the CMS directory Trash adapter. `.jenzi-app-slugs.json` is a bare app-ID-to-slug map. Read missing as empty, propagate malformed data, and reserve under its lock with an atomic write and stable collision suffixes. Keep aliases through Trash, restore and purge so bookmarks never change identity. The host creates app UUIDs and independent Trash UUIDs and provides the base slug. `app.json` remains the publication marker and metadata source. An initializer failure removes its own reservation directory, and any already committed alias remains reserved.

Discover `.trash-apps/<trashId>/.jenzi-trash.json` using the exact `AppTrashMarker` shape. Require valid single-component IDs, real directories and regular marker files. Skip invalid identities and report corrupted JSON. Under the profile lock and app-specific asynchronous removal gate, atomically write the marker beside the app and use one same-filesystem rename as the move commit. Stop/drain app source work first. Cancel before rename; after rename report committed even if preview cleanup fails. Retry the same host-issued ID under lock, recognizing success only if destination and marker agree and live source is absent. A pre-rename failure can leave a marker in the live app, which is ignored by Trash discovery and can be safely retried. Restore uses the original app ID and refuses occupied targets; purge keeps secrets and preview cleanup in the host and addresses the parked record by Trash ID.

**DECISION (security/protocol)** · Keep the formats or introduce a new inventory and migrate. Jenzi prefers format preservation, fail-closed containment and no cross-filesystem copy fallback. The slug write and directory rename commit independently, with alias reservation before publication and no alias mutation during a move.

**Acceptance · Legacy aliases and Trash entries survive interrupted movement.** Seed an older slug index and a parked app. Fail a new app move after writing its marker but before rename, then retry the same Trash ID and reload. The first attempt leaves the app visible only as live. After retry exactly one new parked record exists alongside the seeded one. Restore both original IDs and verify their old aliases and on-disk faces.

## B1 · Route one surface exchange across authorized owner windows

**Replace** delivery and watcher maps in `apps/shell/server/workspace-approvals.ts:14–53`; wire `apps/shell/server/api.ts:239–312,1140–1152,1353–1362` to `@jini-ai/daemon/surface-exchanges`. Keep the exchange store responsible for binding, run lifetime and settlement.

```ts
type OwnerSurface = { ownerId: string; windowId: string; appId?: string };
declare function createWindowExchangeDelivery<Card, Answer>(ports: {
  isActive(surface: OwnerSurface): boolean;
  answer(input: { exchangeId: string; ownerId: string; answer: Answer }): void;
}): {
  watch(input: { surface: OwnerSurface; signal: AbortSignal; send(cards: readonly Card[]): void }): () => void;
  offer(input: { exchangeId: string; initiator: OwnerSurface; direct: boolean;
    signal: AbortSignal; render(windowId: string): Card }): () => void;
  respond(input: { exchangeId: string; from: OwnerSurface; answer: Answer }): void;
};
```

The host authenticates the principal and resolves active window/app membership before calling the adapter; string IDs from request bodies select a candidate window but establish no authority. The exchange store issues the canonical exchange ID and owns strict deadline, tool/run cancellation, and atomic answer validation and settlement. The host owns window IDs and subscriptions. Render a separate addressed card for each eligible same-owner app window and send current snapshots on subscribe and on settlement. A global card stays with the originating window. A direct card goes to its initiating modal and never duplicates in that window's subscription. A closed subscriber is removed immediately; initiated exchanges follow the initiating run or direct operation's abort signal. App switch detaches the old subscription, while ordinary observer disconnect does not settle the exchange. Run close, tool abort, deadline and accepted decision remove all copies. Validation failures remain retryable while the underlying exchange is active. Count an observer send failure as a subscription failure, with no mutation of exchange state.

**DECISION (security/protocol)** · Give every window its own approval or route all windows to one claim. Jenzi prefers one claim, with binding verified before forwarding and first valid settlement winning.

**Acceptance · One workspace answer clears two windows.** Open two authorized windows on app A and one on app B. Offer one app A exchange, disconnect and reconnect a watcher, and submit conflicting decisions from both app A windows. Only app A sees copies, rejoin receives one current card, one decision settles the exchange, and both app A snapshots clear. App B cannot answer.

## B4 · Add revision-aware screen and sketch commands to Canvas

**Replace** screen tool descriptors and handlers in `features/design/src/server/tools.ts:26–30,350–385`, sketch add and arrange at `tools.ts:41–44,430–449`, and reuse the current store boundary in `features/design/src/server/store.ts:98–114`. Host-rendered captures, navigation, Trash UI and drawing merge at `tools.ts:450–464` retain their own policy.

```ts
type ScreenFields = { title: string; frame: 'phone' | 'tablet' | 'desktop'; html: string; x?: number; y?: number };
type BoardRef = { appId: string; boardId: string };
type ScreenRef = { screenId: string; revision: number };
type DesignMutation =
  | ({ command: 'screen.add' } & ScreenFields)
  | ({ command: 'screen.update'; patch: Partial<ScreenFields> } & ScreenRef)
  | ({ command: 'screen.duplicate' | 'screen.remove' } & ScreenRef)
  | { command: 'sketch.add'; kind: 'note' | 'arrow' | 'box'; x: number; y: number; text?: string }
  | { command: 'board.arrange'; items: readonly { id: string; x: number; y: number; scale?: number }[] };
interface CanvasDesignCommands {
  readScreen(input: BoardRef & { screenId: string }, options?: { signal?: AbortSignal }): Promise<Screen>;
  mutate(input: BoardRef & { mutation: DesignMutation; expectedBoardRevision?: number },
    options?: { signal?: AbortSignal }): Promise<{ boardRevision: number; value: Screen | SketchMark | { moved: readonly string[] } }>;
}
```

Extend `@jini-ai/canvas` `createDesignCanvas` with these bindings atop its existing store CAS. Screen update is a patch, duplicate produces a new ID and title and neighboring position, and remove creates a tombstone with Trash metadata in the same CAS. Canvas allocates screen and sketch IDs through the host ID port. IDs live with the records, including screen tombstones. Validate input and the 50-screen, 250-mark, 240-character note and 100-placement limits. Validate positions and optional scale from 0.2 to 4. An arrangement is one atomic move across screens, assets and marks. Only changed screens receive their own revision bump. The store issues the authoritative increasing board revision. Preserve the host's independent per-element drawing merge and screen capture glue.

**DECISION (security/protocol)** · Add per-mark revisions or use board CAS for sketches. Jenzi prefers board CAS with no per-mark revision; screen edits and copies retain explicit screen revision checks. An optional explicit board revision gives stale callers a conflict; existing tools can acquire a current board revision within the mutation boundary. No replay of ambiguous add or duplicate outcomes. After conflict, reread before deciding to submit a fresh command. No partial writes or leaked record IDs on failure.

**Acceptance · Stale screen edits fail without rolling back independent sketch updates.** Load a board twice, add a sketch and update one screen through the first client, then submit the old screen revision through the second. The stale update fails, the sketch remains, and the board and screen revisions reflect only the two accepted mutations.

## B5 · Install and uninstall from the Agent Plugins controller

**Replace** the controller in `features/agent-plugins/src/react/hooks.ts:6–37` and its refresh subscription at `hooks.ts:40–46` with `@jini-ai/admin/agent-plugins` `createAgentPluginsController`. Keep picker/upload size checks at `hooks.ts:75–89` and authoritative install and linked-provider rules at `features/agent-plugins/src/service.ts:50–95`.

```ts
type OperatorInstallSource =
  | { kind: 'local-folder'; path: string }
  | { kind: 'zip-upload'; name: string; bytes: Uint8Array };
interface AgentPluginAdminMutationPort {
  install(input: { source: OperatorInstallSource }): Promise<void>;
  uninstall(input: { pluginId: string }): Promise<void>;
  setEnabled(input: { pluginId: string; enabled: boolean }): Promise<void>;
  list(): Promise<readonly AgentPluginRow[]>;
}
declare function createAgentPluginsController(input: {
  api: AgentPluginAdminMutationPort;
  subscribeExternalRefresh?(refresh: () => void): () => void;
}): {
  install(source: OperatorInstallSource): Promise<boolean>;
  uninstall(id: string): Promise<boolean>;
  setEnabled(id: string, enabled: boolean): Promise<boolean>;
  refresh(): Promise<void>;
  dispose(): void;
};
```

**DECISION (security/protocol)** · Take client-declared trust or derive trust at the operator route. Jenzi prefers server-derived authorization and provenance after validating the upload or local folder. The host maps a ZIP path selected locally into the existing trusted server path flow. An upload name is display metadata, and the controller grants no install capability. The installer issues IDs through its normal manifest/publisher contract. Linked means an agent face mirrors a regular provider plugin; activation changes are refused with `AGENT_PLUGIN_LINKED` and direct the operator to Plugins. Uninstall uses server rules for bundled and enabled plugins and any store-specific refusal. Install publishes then reconciles linked state before reporting success.

Set busy and clear prior action error, await the mutation, then reload the authoritative list on both success and refusal before clearing busy. Retain typed action errors independently of refresh failure. Coalesce external notifications during a mutation into its final reload or a trailing refresh; an older list reply must never overwrite a newer one. Use server transaction/publication boundaries, no optimistic flips or blind mutation retries, and distinguish committed install with refresh failure from an install refusal. Dispose subscriptions with the controller and disregard late results.

**Acceptance · Linked activation refusal preserves server state during refresh.** Start a linked toggle and fire an external refresh while the server declines it. The list is reloaded after settlement, the linked-specific error is visible, the displayed enabled state matches the provider, and disposing removes the refresh subscription.

## B6 · Reject unsafe ZIP entries before normalization and bound manifest reads

**Replace** `features/agent-plugins/src/zip.ts:26–54` and adjust the preflight at `features/agent-plugins/src/service.ts:60–64` and publication adapter at `features/agent-plugins/src/jini-store.ts:163`. Extend `@jini-ai/agent-plugins/lifecycle/yauzl` `createYauzlAgentPluginArchiveReader`; leave final filesystem/install checks in place.

```ts
type ArchiveAdmissionError = 'unsafe-entry' | 'invalid-archive' | 'missing-manifest' | 'limit-exceeded';
type ArchiveBudget = {
  maxArchiveBytes: number; maxEntries: number; maxNameBytes: number;
  maxManifestBytes: number; maxEntryBytes: number; maxTotalEntryBytes: number;
};
interface ValidatedPluginArchive {
  readRootManifest(signal?: AbortSignal): Promise<string>;
  entries(signal?: AbortSignal): AsyncIterable<AgentPluginArchiveEntry>;
  close(): void;
}
declare function createYauzlAgentPluginArchiveReader(input: { yauzl: YauzlPort }, options: ArchiveBudget): {
  open(input: { archive: Uint8Array; signal?: AbortSignal }): Promise<ValidatedPluginArchive>;
};
```

**DECISION (security/protocol)** · Trust parser-normalized paths or classify decoded original names before normalization. Jenzi prefers original-name validation with a single strict decoding policy and typed failures. Use strict UTF-8 for flagged entries and a specified legacy ZIP encoding for unflagged entries. Reject conflicting filename metadata, unsafe path components, invalid encoding, duplicate or ambiguous names, links and unsupported special entries before reading their contents. Apply the same policy to directories and files. Admit only one exact regular root `plugin.json`, selected after bounded validation of the full entry index. Enforce limits on input bytes (Jenzi currently 512,000), index entry count and filename bytes, declared sizes and actual streamed expansion per entry and in total, with a separate host-configured manifest ceiling. Reject ambiguous manifests and report invalid manifest syntax separately from unsafe archive names. An adapter unable to get an original name or a reliable parser rejection must fail closed with a typed error.

Use the same immutable bytes and validated index for preflight and installation. The archive handle identifies the validation attempt and owns parser/stream resources until close, cancellation or failure; no plugin ID is published until installer commit. Never retry bad bytes automatically. A corrected archive opens a fresh handle. Reject before publishing and clean up staging on read failure.

**Acceptance · An archive containing a disallowed entry fails before manifest use.** Pass a fixture with a readable root manifest and an entry the archive policy classifies as unsafe, then pass a separate fixture whose manifest exceeds its configured decompression budget. Expect typed unsafe-entry and limit errors respectively, with no publish, no unbounded manifest read and all handles closed.

## B7 · Fence native session resume by launch identity

**Replace** key and durable binding lifecycle at `features/chat/src/server/agent-sessions.ts:8–54`. Retain launch-scope construction, fallback and lobby authority checks at `features/chat/src/server/agent.ts:564–585,597–599`. Extend daemon `AgentSessionStore` with a binding port usable over Jenzi's durable JSON during adoption.

```ts
type ResumeFence = {
  agentId: string; model?: string; reasoning?: string;
  toolScope: string; nativeStateNamespace?: string;
};
type ResumeBinding = { conversationId: string; attempt: string };
interface FencedAgentSessionStore {
  begin(input: { conversationId: string; fence: ResumeFence; previousReplyId?: string }):
    { binding: ResumeBinding; resumeSessionId: string | null };
  finish(input: { binding: ResumeBinding; replyId?: string; sessionId?: string }): void;
}
```

Equivalence is exact equality of the selected agent and resolved model, normalized reasoning (empty and `default` equivalent), host-native store namespace and opaque host scope discriminator. Preserve current scope inputs: working directory, workspace platform, exposed tools, permission options, read-only lobby and ordered folder grants. Treat any changed or unrecognized scope as different. Host owns conversation/reply IDs and discriminators, native runtime issues session IDs, store issues attempt IDs. Consume the previous binding at begin under the store lock, even on a miss. Only the current attempt may finish and install a successor after a successful reply with both IDs. Abort/failure clears its reservation. A late finisher cannot overwrite the current one. Keep the bounded 128-row profile store and propagate unreadable storage as an error. A retry after a rejected resume uses the transcript and a fresh native session in the same attempt.

**DECISION (security/protocol)** · Bulk migrate old keys or dual-read only verifiable records. Jenzi prefers exact recognition of its existing tuple encoding, including the `jenzi-codex-state-v1` suffix where required, followed by rewrite on successful finish. Incomplete or unknown legacy keys and pre-namespace Codex IDs cannot resume. Never carry a lobby session into another unscoped turn once the lobby acquired a workspace.

**Acceptance · Resume requires the same fence and previous reply.** Seed an exact current Jenzi tuple and verify that the first matching begin consumes it. Race a later begin against the first finish and verify only the newest attempt may publish a binding. Change the reasoning or tool scope on the next begin and verify it returns no native session even with the correct previous reply.

## B9 · Withdraw the named provider-check migration request

**Withdraw B9 as a migration-ID handoff.** Jenzi has no registered provider-CHECK migration ID or ledger step. It has a real inline SQLite schema upgrade at `features/ai-providers/src/credentials.ts:16–49`, called before binding at `features/ai-providers/src/settings.ts:102`. The actual source schema is `features/ai-providers/src/credentials-schema.sql:1–15`, instantiated with the old subset of the preset IDs in `CHECK(provider IN (...))`. It is the single-owner `personal-execution` `secrets_vault` table with `owner_key = 'jenzi'`, one row per workspace/kind/principal and existing sealed columns and revision. The comment's `0012_secrets_vault` is Tovu provenance. The extraction notes' `0000_secrets_vault_schema` is a Jini candidate on a different ref. Neither is a Jenzi migration identifier. The current Jenzi signature is `ensureCredentialSchema(db: DatabaseSync): void`. The candidate Jini export shape in the extraction notes is `export const secretsVaultMigrations: readonly MigrationStep<KyselyKernel<unknown>>[]`.

Separate adoption request if Jini takes the actual source schema: export a vault migration list from `@jini-ai/db/secrets-vault/migrations` for the host to run through `@jini-ai/db/migrate` before opening `SqlSecretsVaultRepo`. Accept this specific legacy layout, preserve the single-slot uniqueness and exact provider IDs including hyphenated IDs, and use one transaction for schema, unchanged rows and ledger. The migration assigns no new credential IDs, touches no key material and completes at transaction commit. Recognize a completed ledger on retry; unknown or dependent schema fails with the original database intact. Already-recorded, incompatible DDL must be reported distinctly. **DECISION (security/protocol)** · Prefer a vault-owned generic provider policy with host-owned provider/endpoint pairing over a product-specific fixed provider CHECK in the vault.

**Acceptance · A legacy Jenzi vault opens with its existing row under the target schema.** Seed the exact old template and a sealed fixture, run the candidate migration twice, then reopen and save a newer approved provider through the host. Verify that row IDs and sealed fields survive migration and both invocations commit at most one migration step. In the absence of an adopted Jini migration, the inline bootstrap remains the source of truth.
