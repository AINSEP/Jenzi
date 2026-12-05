# Generic Entity Port — Design

- **Agent:** Software Architect (persona loaded: `AI-Dev-Shop/agents/software-architect/skills.md` v2.0.0; `framework/governance/anti-hallucination-policy.md`)
- **Date:** 2026-09-05
- **Status:** DESIGN ONLY — nothing in Jini or `apps/admin` was modified except two throwaway prototype files (§12).
- **Evidence labels:** `Confirmed` = read from the cited file at the cited line. `Inferred` = drawn from cited evidence, not stated by it. `UNVERIFIED` = plausible, not established.

---

## 0. Executive verdict

**The generic entity port is buildable, and the type-level half is already proven to compile against the real package (§12).** But it does not rescue the central bet in the form the bet was stated, and the reason is a finding the spike's four failures partly obscured:

> **`@jini-ai/admin` ships no admin screens at all.** `Confirmed`: the only `.tsx` files in the entire package are `DataTable`, `Sidebar`, `RowMenu`, `ConfirmButton`, `ConfirmDialog`, and `InteractiveHtmlEditor` (`find /Users/la/Programming/Jini/packages/admin/src -name '*.tsx' -not -path '*__tests__*'`). The package is a nav shell, a table, two dialogs, a route matcher, and 18 **type-only** port interfaces (`Jini/packages/admin/src/core/index.ts:57` — every port is `export type`, so there is not one line of runtime port code to inherit).

The Members screen the spike rendered at `:5373/admin/members` is **`Zana/apps/admin/src/features/members`** — package `@app-chassis/admin` (`Zana/apps/admin/package.json:2`), a 50KB `panels.tsx` plus 32 feature folders that live in this repo, not in the npm package. So what the spike actually proved is "implement the port and inherit **Zana's vendored Tovu admin**", not "inherit an admin for free from `@jini-ai/admin`".

That reframing decides the whole design, and it is what §7's Collections answer turns on.

**Verdict on the three asks:**

| Ask | Verdict |
|---|---|
| Generic entity port (descriptor + CRUD + list) | **Build it.** Typechecks today; no blocking dependency. |
| Field kinds `relation` / `media` / `json` | **Build `relation` and `json`. Defer `media`.** Precise spec in §3.4. Blast radius is far smaller than the module header implies — §3.2. |
| Registration API replacing hardcoded singletons | **Build it, by extending `createAdminClient`'s inferred-map idiom.** But literal "zero `panels.tsx` edits" costs exactly one one-time platform edit — §6.3. |
| REPLACE / WRAP / SIT BESIDE Collections | **SIT BESIDE, with a stated convergence trigger.** Argued in §7. |

---

## 1. What the evidence establishes before any design

### 1.1 Two disconnected generic systems, and neither is in the package

`Confirmed`:

- `Zana/apps/admin/src/features/collections/` is generic over arbitrary entities — `CollectionEntryEditor.tsx:120` holds `FIELD_CONTROLS: Record<ContentTypeFieldDef["kind"], Control>`, an exhaustive per-kind control map, and `DynamicField` (`:128-157`) renders any declared field with no per-entity code. **This is already "render detail/edit without per-entity hand-written screens", built and shipping.**
- It reaches the backend through `@/lib/api`, never `@jini-ai/admin/core`: `collections-dependencies.hooks.ts:1`, `collection-entries-dependencies.hooks.ts:1`, `collection-entry-editor-dependencies.hooks.ts:1` all `import { api } from "@/lib/api"`.
- `@jini-ai/admin` has zero content-type/collections surface. `Confirmed` by grep across `Jini/packages/admin/src` — the only hits for "collection/contentType/content-type" are in unrelated file comments (`ports/menus.ts`, `core/manifest/types.ts`).

So the "one generic mechanism bypasses ports" finding is sharper than stated: the generic mechanism is not merely outside the ports, it is **outside the package entirely**, in a downstream app.

### 1.2 The enum is already forked three ways

`Confirmed`:

| Declaration | File | Consumers |
|---|---|---|
| Canonical | `Jini/packages/cms/src/content-types/types.ts:22` | cms write-service, `index-provisioning.ts`, Tovu `apps/website` |
| Zana admin copy | `Zana/apps/admin/src/lib/api.ts:1352` | `features/collections` |
| Tovu admin copy | `Tovu/apps/admin/src/lib/api.ts:1351` | Tovu `features/collections/Collections.tsx:94` |

The two admin copies are hand-duplicated, not imported. This is failure 3 (port drift) in its purest form, and it is also — usefully — a **blast shield**: widening the cms enum cannot break either admin, because neither reads it. `Inferred` from the three declarations above.

### 1.3 The list contract has no pagination anywhere in the stack

`Confirmed`, four independent points:

1. `Zana/apps/admin/src/lib/api.ts:2659` — `listEntries: (options: { type?: string } = {})`. Type filter only.
2. `Jini/packages/cms/src/entries/list.ts:43-50` — `listEntries` accepts `{repo, workspaceId, type}` and calls `repo.listByWorkspace({workspaceId, type})`. It **drops** the `status`/`orderBy`/`limit` its own port declares at `:27-34`.
3. `Jini/packages/cms/src/entries/list.ts:19-35` — `EntryListPort` has no offset and no cursor. There is no pagination primitive to push down to.
4. `Jini/packages/admin/src/react/components/DataTable.tsx:18-24` — "**No pagination.** Zero of 25… Pagination and row selection stay cut."

Requirement 3 (pagination) therefore has no existing implementation to extend at any layer. It is new construction. §4 and §5.2 say where it goes.

### 1.4 The security-critical module has no live DDL consumer

This is the single most decision-changing fact in the investigation, and it materially lowers the cost of §3.

`Confirmed`:

- `Jini/packages/cms/src/content-types/index-provisioning.ts:12` calls itself "THE HIGHEST-SECURITY-SEVERITY MODULE IN THE 5-PACKAGE PIPELINE", because its output lands in `CREATE INDEX … CAST(…)` DDL.
- It never executes DDL itself: `:27-29` — "this module only decides what to build, never executes DDL itself"; the injected `indexProvisioner` port is the only thing that issues real DDL.
- **In Tovu, that port is a no-op in production.** `Tovu/apps/website/src/server/runtime/composition/deps.ts:1333` and `app.ts:660` both wire `new NoopContentTypeIndexProvisioner()`. Its three methods are empty bodies: `Jini/packages/cms/src/content-types/repo.memory.ts:64-68`.
- Tovu's own wiring comment says so explicitly (`deps.ts:1327-1331`): *"`contentTypeIndexProvisioner` stays a no-op: building the real ADR-022 §3 expression-index DDL executor is a separate, larger work item this dispatch's scope does not cover."*
- `Confirmed`: `grep -rn "mapFieldKindToCast(" Tovu/apps Tovu/server` returns **no call sites**. Nothing in Tovu invokes it.

**What this does and does not mean.** It does **not** mean the module's invariants can be relaxed — they must hold for the day the executor is built, and that day is exactly when a latent hole becomes a live one. It **does** mean that adding two keys to a hardcoded literal table today has zero production DDL exposure, and that the `queryable` flag is currently decorative end-to-end. A change that would otherwise need a DDL-injection review pass needs a type-level review pass instead.

### 1.5 Panel registration is frozen at module-import time

`Confirmed`: `Zana/apps/admin/src/App.tsx:47` — `const PANELS_BY_ID = new Map(ADMIN_PANELS.map(…))`, evaluated at module scope, with the comment "Built once; `ADMIN_PANELS` is a module constant." `App.tsx:85` and `:88` pass `ADMIN_PANELS` directly to `matchRoute`.

`Confirmed`: `Zana/apps/admin/src/nav.ts:62` computes `buildNav(ADMIN_PANELS)` **lazily** and caches it, with a header (`:35-46`) explaining that eager computation broke on an import cycle.

So nav is late-bound and routing is early-bound. A runtime registry cannot inject a panel into routing after `App.tsx` is imported. §6.3 handles this.

`Confirmed`: `resolvePanels` (`Jini/packages/admin/src/core/manifest/rules.ts:29`) — the package's existing capability-gating mechanism — **is never called by Zana**. Grep across `App.tsx`, `App.hooks.tsx`, `nav.ts`, `main.tsx` finds `matchRoute` and `resolveAgentPageId` only. `AdminPanel.requires` (`manifest/types.ts:147`) is therefore inert in this app: a panel declaring `requires: ["entities"]` mounts unconditionally. Any gating must be done by the registry, not by `requires`.

---

## 2. The entity descriptor

### 2.1 Shape

Placed in a new file `Jini/packages/admin/src/core/ports/entities.ts`, exported additively from `ports/index.ts` and `core/index.ts`. Types only, matching every other port in the directory.

```ts
/** Identifier-grammar-gated: ^[a-z][a-z0-9_]{0,63}$ — the same gate a content-type key passes. */
export interface AdminEntityDescriptor {
  readonly name: string;              // "recipe" — also the URL segment
  readonly labelSingular: string;     // "Recipe"
  readonly labelPlural: string;       // "Recipes"
  /** Which field renders as a row's human-readable title in lists AND in relation pickers.
   *  Must name a field of kind "text" on this descriptor. */
  readonly titleField: string;
  readonly fields: readonly AdminEntityField[];
}

type FieldBase = {
  readonly name: string;
  readonly label?: string;
  readonly required?: boolean;
  readonly queryable?: boolean;
};

export type AdminEntityField =
  | (FieldBase & { readonly kind: "text" | "integer" | "real" | "boolean" | "datetime" })
  | (FieldBase & { readonly kind: "media" })
  | (FieldBase & { readonly kind: "relation"; readonly target: string })
  | (Omit<FieldBase, "queryable"> & { readonly kind: "json"; readonly queryable?: false });
```

Three decisions worth defending:

**`relation` carries a required `target`.** A discriminated union, not a flat interface with an optional field. `AdminEntityField` is a **new** type, so making it a union costs nothing — unlike `ContentTypeFieldDef` (§3.5), which is already exported and cannot become one additively.

**`json` types `queryable` as `false | undefined`.** `queryable: true` on a json field is a *compile* error, not a runtime rejection. The storage-only rule is structural where the type is new. Where it is not (the cms side), §3.4 specifies the runtime guard instead.

**Identity is `id: string`, never composite.** `Confirmed` precedent: every existing port's entity is `id`-keyed (`ports/members.ts:19`, `AdminEntry` at `lib/api.ts:1377`). A composite key would break the `/:entityName/:id` route pattern that `AdminRoutePattern` (`manifest/types.ts:47-77`) can express — it has "deliberately no wildcard/splat and no regex".

### 2.2 Row-type derivation

`Confirmed by compilation` (§12): a descriptor declared `as const satisfies AdminEntityDescriptor` derives its own row type, with `required: true` fields non-optional and everything else optional:

```ts
type RowOf<D extends AdminEntityDescriptor> = { readonly id: string } & {
  readonly [F in D["fields"][number] as F["name"] & RequiredNames<F>]: FieldValue<F>;
} & {
  readonly [F in D["fields"][number] as F["name"] & Exclude<F["name"], RequiredNames<F>>]?: FieldValue<F>;
};
```

`RowOf<typeof recipeDescriptor>` resolves to `{ id: string; title: string; author_id: string; created_at: string; ingredients?: unknown }` under `strict: true`. An adapter that omits `title` fails to compile; `recipe.author_id` is a `string` without a cast; `recipe.ingredients` is `unknown`, so the storage-only promise is enforced by the type rather than by documentation.

---

## 3. Field kinds — evaluation, then spec

The mission asked me to **evaluate, not assume**, the proposal: keep the 5 scalars, add `relation` and `media` as closed-enum entries with fixed CAST targets, add `json` as storage-only, defer `enum`.

### 3.1 Verdict per kind

| Kind | Verdict | Reasoning |
|---|---|---|
| 5 scalars | **Keep unchanged** | No argument against. Every literal in `KIND_TO_CAST_LITERAL` (`index-provisioning.ts:62-68`) stays byte-identical. |
| `relation` | **Add. Required by the acceptance test.** | `Recipe.authorId` is the thing the spike exists to test. Storage class is a foreign id string → `"TEXT"`, an existing literal. Adds no new value to the DDL alphabet. |
| `json` | **Add, storage-only.** | Not optional-nice-to-have: `Recipe.ingredients` is `string[]` (`dummy-recipes-app/data.ts:26`) and **no scalar kind can hold it**. Without `json` the acceptance test's own entity does not fit. |
| `media` | **Defer with `relation`.** *(departs from the proposal)* | See §3.3. |
| `enum` | **Defer.** Agreed. | Nothing in the acceptance test needs it, and its `queryable` semantics (index the label or the ordinal?) is a real design question with no forcing case. |

### 3.2 Why adding to the CAST table is safe — and where the real risk actually is

The module header's severity claim rests on one property (`index-provisioning.ts:15-16`): *"`mapFieldKindToCast` never interpolates an operator-supplied string — it is a fixed, hardcoded 5-entry table."* Adding a sixth key whose value is the literal `"TEXT"` — a string already in the table twice (`text` and `datetime`) — does not weaken that property. The table stays a lookup; no concatenation is introduced; the DDL alphabet does not grow by one character.

The exhaustiveness is compiler-enforced: `KIND_TO_CAST_LITERAL` is typed `Record<ContentTypeFieldKind, string>`, so widening the union breaks the object literal until an entry is added. That guarantee must be preserved, and §3.4 preserves it by narrowing the table's key type to the *indexable* subset rather than dropping the `Record`.

**The real risk is not the CAST table. It is `json` reaching a `provision` path.** If `json` joins `ContentTypeFieldKind` and nothing else changes, `Record<ContentTypeFieldKind, string>` *demands* a `json` entry, and `mapFieldKindToCast("json")` would then return a CAST token for a value that is by definition unindexable. That is the hole to close, and §3.4 closes it structurally.

Second-order risk, worth naming: `conformsToKind` (`Jini/packages/cms/src/entries/field-validation.ts:55-69`) is a `switch` with `default: return false`. Widening the union does **not** break it at compile time — it silently rejects every value of every new kind. A spec that widens the enum without adding arms there produces a content type whose fields can be declared but never written. `Confirmed` from the switch body.

### 3.3 Why `media` is deferred (departure from the proposal)

`relation` and `media` are the same shape at rest — both are "a foreign id, stored as TEXT" — which is exactly the argument for adding them together, and exactly the argument against. A `media` kind implies a media *picker* in the generic editor, which implies `AdminMediaPort` (`Jini/packages/admin/src/core/ports/media.ts`) is wired, which is a second port dependency the acceptance test does not exercise and the dummy Recipes app does not have.

Adding `media` now buys a kind whose only distinguishing behavior — the picker — cannot be built or tested in this pass, leaving a kind that renders as a bare text input and is indistinguishable from `text`. That is a compatibility obligation with no paying customer, which is the same reasoning `DataTable`'s header (`:22-24`) uses to justify cutting pagination and row selection, and the same reasoning `ports/README.md:12-27` uses to justify having no `execution` port.

`media` should be added in the same shape as `relation` (a `target`-less variant mapping to `"TEXT"`) the moment a generic screen needs a picker. The §3.4 spec is written so that addition is a two-line diff.

### 3.4 PRECISE SPEC for `index-provisioning.ts` — for a later reviewed pass, NOT now

> **Not applied.** `index-provisioning.ts` was opened read-only. This section is the change request a reviewer should evaluate on its own merits.

**Constraint that shapes every line below:** `mapFieldKindToCast` and `buildQueryableFieldIndexName` are **publicly exported** (`Jini/packages/cms/src/content-types/index.ts:58-59`) and documented there as "what a host's own DDL provisioner" uses. Tovu re-exports them (`Tovu/apps/website/src/features/content-types/index.ts:64`). Narrowing an exported function's parameter type is a breaking change. **No exported signature below changes.**

---

**Change 1 — `types.ts`: split the union, do not just widen it.**

In `Jini/packages/cms/src/content-types/types.ts`, replacing lines 22-35:

```ts
/** CIC U-001-B1 — the closed, 5-entry INDEXABLE scalar set. Unchanged: every value that has ever
 *  reached a CAST literal is still here, in this order. */
export const CONTENT_TYPE_SCALAR_KINDS = ["text", "integer", "real", "boolean", "datetime"] as const;

/** Kinds that MAY carry `queryable: true` and therefore MAY reach `mapFieldKindToCast`.
 *  Every member must have an entry in `KIND_TO_CAST_LITERAL`; the compiler enforces this. */
export const INDEXABLE_FIELD_KINDS = [...CONTENT_TYPE_SCALAR_KINDS, "relation"] as const;
export type IndexableFieldKind = (typeof INDEXABLE_FIELD_KINDS)[number];

/** Kinds stored verbatim in `fieldsJson` and NEVER indexed, sorted, or filtered on. */
export const STORAGE_ONLY_FIELD_KINDS = ["json"] as const;
export type StorageOnlyFieldKind = (typeof STORAGE_ONLY_FIELD_KINDS)[number];

/** UNCHANGED NAME AND MEANING for every existing consumer; widened by exactly two members. */
export const CONTENT_TYPE_FIELD_KINDS = [
  ...INDEXABLE_FIELD_KINDS,
  ...STORAGE_ONLY_FIELD_KINDS,
] as const;
export type ContentTypeFieldKind = (typeof CONTENT_TYPE_FIELD_KINDS)[number];

export function isContentTypeFieldKind(value: unknown): value is ContentTypeFieldKind { /* unchanged body */ }

/** NEW. The gate `mapFieldKindToCast` uses instead of `isContentTypeFieldKind`. */
export function isIndexableFieldKind(value: unknown): value is IndexableFieldKind {
  return typeof value === "string" && (INDEXABLE_FIELD_KINDS as readonly string[]).includes(value);
}
```

*Ordering note, load-bearing:* `CONTENT_TYPE_FIELD_KINDS` must keep `text, integer, real, boolean, datetime` as its first five members in that order, because `mapFieldKindToCast`'s error message (`index-provisioning.ts:82`) interpolates `CONTENT_TYPE_FIELD_KINDS.join("|")`. The spread order above preserves it; existing error text gains `|relation|json` and nothing else.

---

**Change 2 — `index-provisioning.ts:62-68`: narrow the table's key type, add one entry.**

```ts
-const KIND_TO_CAST_LITERAL: Record<ContentTypeFieldKind, string> = {
+/** U-001-B1 — the fixed, hardcoded `kind` -> SQL `CAST` type-token table. Keyed by
+ *  `IndexableFieldKind`, NOT `ContentTypeFieldKind`: a storage-only kind has no CAST target, and
+ *  typing the table over the wider union would force one to be invented. The `Record` is what
+ *  makes exhaustiveness compiler-enforced — adding a member to `INDEXABLE_FIELD_KINDS` fails the
+ *  build until an entry appears here. Do not replace it with a partial or an index signature. */
+const KIND_TO_CAST_LITERAL: Record<IndexableFieldKind, string> = {
   text: "TEXT",
   integer: "INTEGER",
   real: "REAL",
   boolean: "BOOLEAN",
   datetime: "TEXT",
+  /** A foreign entity id. Same storage class as `text` — this adds a KEY to the table, never a new
+   *  value to the DDL alphabet: "TEXT" already appears twice above. */
+  relation: "TEXT",
 };
```

**Change 3 — `index-provisioning.ts:79-86`: same signature, stricter gate.**

```ts
-export function mapFieldKindToCast(kind: ContentTypeFieldKind): string {
-  if (!isContentTypeFieldKind(kind)) {
+export function mapFieldKindToCast(kind: ContentTypeFieldKind): string {
+  // Gate narrowed from `isContentTypeFieldKind` to `isIndexableFieldKind`. The PARAMETER type is
+  // deliberately unchanged (widening it would break `@jini-ai/cms`'s public consumers — see
+  // `content-types/index.ts:58`); the runtime gate is what excludes storage-only kinds. For all
+  // five pre-existing kinds both predicates agree, so behavior is byte-identical for every input
+  // that could exist before this change.
+  if (!isIndexableFieldKind(kind)) {
     throw new InvalidFieldKindError(
-      `'${String(kind)}' is not one of the closed field-kind enum (${CONTENT_TYPE_FIELD_KINDS.join("|")}) — U-001-B1`
+      `'${String(kind)}' is not an indexable field kind (${INDEXABLE_FIELD_KINDS.join("|")}) — U-001-B1`
     );
   }
   return KIND_TO_CAST_LITERAL[kind];
 }
```

**Change 4 — `index-provisioning.ts:131-137`: narrow `newKind` only.**

```ts
 export type FieldIndexState = { kind: ContentTypeFieldKind; queryable: boolean } | undefined;

 export interface FieldIndexTransition {
   action: "none" | "provision" | "teardown" | "reprovision";
-  /** Present only for `provision`/`reprovision` — always the field's POST-call kind. */
-  newKind?: ContentTypeFieldKind;
+  /** Present only for `provision`/`reprovision` — always the field's POST-call kind, and always
+   *  indexable: a storage-only kind cannot be `queryable`, so it can never reach these two arms.
+   *  Guarded by the write-service check in Change 5, which runs before this resolver. */
+  newKind?: IndexableFieldKind;
 }
```

`FieldIndexState.kind` stays `ContentTypeFieldKind` — the resolver must still *accept* `{kind: "json", queryable: false}` and answer `{action: "none"}`, which it does unchanged (`:155`).

`resolveFieldIndexTransition`'s body then needs `params.after!.kind` narrowed at `:157` and `:159`. Because Change 5 makes the storage-only-and-queryable combination unreachable, the correct form is an assertion with a named reason rather than a silent cast:

```ts
if (!beforeQueryable && afterQueryable) {
  const kind = params.after!.kind;
  // Unreachable: the write-service guard chain rejects `queryable: true` on a storage-only kind
  // before any transition is resolved. Asserted rather than assumed so a future caller that
  // bypasses the chain fails loudly here instead of producing an index for an unindexable kind.
  if (!isIndexableFieldKind(kind)) throw new InvalidFieldKindError(/* … */);
  return { action: "provision", newKind: kind };
}
```

**Change 5 — `write-service.ts`: one new guard, at one fixed position.**

The CIC U-002-B1 guard order is binding (`write-service.ts:32`): *key grammar → reserved-key → field-name grammar → field-kind → queryable-cap*. The new check goes **between field-kind and queryable-cap**, in both `registerContentType` (after `:184`) and `updateContentTypeFields` (after `:282`):

```ts
if (!isIndexableFieldKind(field.kind) && field.queryable) {
  return { ok: false, error: new StorageOnlyFieldNotQueryableError(
    `field '${field.name}' has storage-only kind '${field.kind}' and cannot be queryable`) };
}
```

New error class in `errors.ts` alongside the twelve existing ones (`errors.ts:17-125`), mapped to `400 VALIDATION_ERROR` by both boundary callers exactly as `InvalidFieldKindError` already is.

**Change 6 — `entries/field-validation.ts:55-69`: two new `conformsToKind` arms.**

Without this, the widened enum yields fields that can be declared but never written (§3.2).

```ts
 case "text":
 case "datetime":
+// A foreign entity id. String-shaped like `text`; referential integrity is NOT checked here —
+// this function is a runtime-shape check with no repo access, and inventing one would put an I/O
+// dependency in a module whose header (`:29-31`) commits to having none. See design §10.3.
+case "relation":
   return typeof value === "string";
 …
+// Storage-only: any JSON-serializable value conforms, including `null`. This is the ONLY kind
+// whose values are not shape-checked, which is the definition of storage-only.
+case "json":
+  return true;
```

**Change 7 — `field-defs.ts`: no change.** `Confirmed`: it validates structure only and delegates `kind` to `isContentTypeFieldKind` (`field-defs.ts:32-36`), which widens correctly on its own.

**Change 8 — `agent-tools.ts`: verify, do not assume.** `index-provisioning.ts:38-39` says the agent-facing JSON Schemas publish `IDENTIFIER_GRAMMAR_PATTERN` rather than restating it. `UNVERIFIED` whether `content-types/agent-tools.ts` also enumerates the kind list into a schema `enum`. If it does, it widens automatically only if it spreads `CONTENT_TYPE_FIELD_KINDS`; if it restates the five literals, it must be updated or agents cannot declare the new kinds. **A reviewer must check this file before applying.**

**Change 9 — the two admin `lib/api.ts` copies.** `Zana/apps/admin/src/lib/api.ts:1352` and `Tovu/apps/admin/src/lib/api.ts:1351` are independent declarations (§1.2) and do **not** widen automatically. Zana's must be widened by hand for Collections to offer the new kinds; **Tovu's must not be touched** (mission constraint), which means Tovu's Collections screen keeps offering exactly the five kinds it offers today — no behavior change, which is the desired outcome for a live product.

### 3.5 Why `ContentTypeFieldDef` does **not** become a discriminated union

The cleanest expression of "a `relation` must name a target" is a union, and `AdminEntityField` (§2.1) uses one. `ContentTypeFieldDef` (`types.ts:37-42`) cannot: it is exported, consumed by Tovu, and turning a flat interface into a union is a breaking change for anything that constructs one generically. The consequence is real and must be stated: **on the cms side, a `relation` field's `target` has nowhere to live.**

Options, with the recommendation:

- **(a) Recommended.** `relation`'s target lives only in the admin-side `AdminEntityDescriptor`. The cms layer stores a `relation` as an opaque TEXT id with no declared target — exactly as much as it stores today for any `text` field. Referential integrity is an application concern, unenforced, and honestly labeled as such.
- (b) Add an optional `target?: string` to `ContentTypeFieldDef`. Additive and legal, but it makes an optional field mandatory-in-practice for one kind — the precise shape `field-defs.ts:46-50` rejects ("Any other key is rejected rather than ignored"). It would also require adding `target` to `FIELD_DEF_KEYS`, changing the closed key set.
- (c) A parallel `ContentTypeRelationDef[]` alongside `fields`. Two sources of truth for one type's schema. Rejected.

**(a)**, and it costs what §10.3 says it costs.

---

## 4. CRUD + list contract

New in `Jini/packages/admin/src/core/ports/entities.ts`, alongside the descriptor:

```ts
export interface AdminEntityListQuery {
  readonly limit?: number;
  /** Opaque forward cursor from a prior page's `nextCursor`. NOT an offset — an offset cannot be
   *  made stable under concurrent writes, and every backend this port will front (SQLite today) can
   *  express keyset pagination over `(sortField, id)`. */
  readonly cursor?: string;
  readonly filter?: readonly AdminEntityFilter[];
  readonly sort?: { readonly field: string; readonly direction: "asc" | "desc" };
}

export interface AdminEntityFilter {
  readonly field: string;
  readonly op: "eq" | "neq" | "lt" | "lte" | "gt" | "gte";
  readonly value: string | number | boolean;
}

export interface AdminEntityPage<TRow> {
  readonly items: readonly TRow[];
  /** Absent on the last page. */
  readonly nextCursor?: string;
  /** Optional: a backend that cannot count cheaply omits it, and the UI renders "Next" without a
   *  total rather than blocking on a count query. */
  readonly total?: number;
}

export interface AdminEntityPort<D extends AdminEntityDescriptor> {
  readonly descriptor: D;
  list(query?: AdminEntityListQuery): Promise<AdminEntityPage<AdminEntityRow<D>>>;
  get(id: string): Promise<AdminEntityRow<D> | null>;
  create(input: Omit<AdminEntityRow<D>, "id">): Promise<AdminEntityRow<D>>;
  update(id: string, patch: Partial<Omit<AdminEntityRow<D>, "id">>): Promise<AdminEntityRow<D>>;
  /** Optional: an entity that cannot be deleted simply omits it, and the generic screen renders no
   *  delete affordance — the same "absence means the capability does not exist" convention
   *  `AdminMembersPort` uses for its missing `enableMember` (`ports/members.ts:8-14`). */
  remove?(id: string): Promise<void>;
}
```

Four contract decisions:

**Cursor, not offset.** Stated above. It also matches what the cms layer can actually do: `EntryListPort` (`entries/list.ts:27-34`) already pushes `orderBy`/`limit` into the query rather than slicing in JS, and its header (`:9-13`) records an audit finding against doing otherwise.

**`filter`/`sort` name fields, and the adapter validates.** The port cannot enforce that a filtered field is `queryable` — it is a type-only interface. The **generic screen** must only offer filter/sort controls for fields where `queryable === true`, and an adapter must reject a filter on a non-queryable field rather than silently scanning. Stated as a contract obligation in the port's doc comment, checked by a contract test (§11).

**No `expectedVersion` on `update`.** Every existing Tovu-derived write carries one (`api.ts:2666`, `contentTypeLifecycle`, `entryLifecycle`). It is omitted here deliberately: a vibecoded app's in-memory store has no version column, and requiring one would make the smallest honest adapter impossible to write — which is the failure mode the whole exercise is trying to avoid. An entity that *does* want optimistic concurrency declares a `version` field of kind `integer` and enforces it inside its own `update`. **This is a real weakening relative to the existing ports and should be re-examined if a multi-writer entity ever appears.**

**No lifecycle/publish.** `AdminEntry` carries `status: "draft" | "published" | "unpublished"` (`api.ts:1375-1377`) because it is a CMS entry. A generic entity has no publication concept. An app that wants one declares a `status` field of kind `text`.

---

## 5. Rendering without per-entity screens

### 5.1 The list

`Confirmed by compilation` (§12): a single `EntityList` component takes an erased port and renders any entity — columns derived from `descriptor.fields`, `relation` cells rendering the target's title instead of a raw foreign id, `json` cells rendering `JSON.stringify`, and no entity name appearing anywhere in the component. It typechecks against the **real** `DataTable` from `@jini-ai/admin/react` with no `any` and no prop changes to that component.

### 5.2 Pagination sits outside `DataTable`

`DataTable` has no pagination and its header (`:18-24`) argues that cut was correct. The design does **not** ask to change it. The pager is a sibling element rendered by `EntityList` below the table, driven by `AdminEntityPage.nextCursor`. This keeps the change additive: `DataTable` is untouched, so Tovu — which consumes it through the same symlink — sees no diff at all.

### 5.3 The detail/edit form

Reuse the pattern that already works: `CollectionEntryEditor.tsx:120`'s `FIELD_CONTROLS: Record<kind, Control>`, extended with two entries.

- `relation` → a select populated from `registry[field.target].list({limit: N})`, labeled by that descriptor's `titleField`. This is the one control that needs the registry rather than just the descriptor, and it is the reason the registry is a *map* rather than an array (§6).
- `json` → a `<textarea>` with `JSON.parse` on blur and an inline parse error. Deliberately not a structured editor: a structured editor for arbitrary JSON is a project, and this control's job is to make `Recipe.ingredients` round-trip.

**Bounded-list caveat, stated up front:** the relation select loads the first N target rows. For a target with 50,000 rows this is wrong, and the fix is a typeahead backed by `list({filter: [{field: titleField, op: "eq", …}]})` — which requires the target's `titleField` to be `queryable`. Recommend shipping the bounded select with an explicit `N` and a "showing first N" affordance rather than a silently truncated one.

---

## 6. Registration API

### 6.1 Extend `createAdminClient`, do not invent

`Confirmed`: `Jini/packages/admin/src/core/transport/types.ts:77` and `http.ts:105-120` define the idiom — a map of factories, `TGroups` inferred, host-owned and Jini-shipped entries indistinguishable. Its header (`:6-32`) states the exact problem this design has: *"there is no way for a host to add a route group without editing the file… A host adding a route is a factory plus one line in the map — it never edits a Jini file."*

`ToolRegistry` (`Jini/packages/core/src/tool-registry.ts:202-208`) was the other candidate. It is the wrong shape here: it is append-only with imperative `register()` calls and it deliberately **hides** what it holds (`list()` returns descriptors only, never handlers — `:12-19`). A generic entity screen needs the opposite: to reach into the registry, pull out the port for `field.target`, and call `list()` on it (§5.3). Using `ToolRegistry`'s idiom would mean either breaking its central invariant or bolting a second retrieval path onto it.

```ts
export function createAdminEntityRegistry<
  TPorts extends Record<string, AdminEntityPort<AdminEntityDescriptor>>
>(ports: TPorts): AdminEntityRegistry<TPorts>;
```

Same signature shape, same inference, same "one line in the map" ergonomics.

### 6.2 Unregistered behavior stays byte-identical

Three properties, each mechanical rather than promised:

1. **New files only.** `ports/entities.ts` is new; `ports/index.ts` and `core/index.ts` gain `export type` lines. No existing type changes. `Confirmed` that this is the established pattern — `ports/index.ts:114-126` shows the forms/menus slice added exactly this way.
2. **Empty registry ⇒ zero panels.** The generic panel's presence is computed from the registry, not from `requires` — because `resolvePanels` is never called by Zana (§1.5) and `requires` is therefore inert. `Object.keys(registry).length === 0` ⇒ contribute no panel ⇒ no nav row, no route, no diff.
3. **Every new field kind is a value that could not previously exist.** No stored content type has `kind: "relation"` or `"json"`, so every new rejection path and every new `conformsToKind` arm is unreachable for existing data. This is what makes §3.4 additive in behavior and not merely in diff shape.

### 6.3 The `panels.tsx` problem — and the honest answer

The acceptance test says **zero `panels.tsx` edits**. Here is what is actually achievable.

`App.tsx:47` freezes `PANELS_BY_ID` at module-import time and `:85`/`:88` pass the module constant `ADMIN_PANELS` straight to `matchRoute` (§1.5). A runtime registry cannot inject a panel into routing after that module is imported. Three options:

- **(A) Recommended — one generic panel entry, added once.** A single `entities` panel is added to `ADMIN_PANELS` one time, with `routes: [{pattern: "/:entityName/:id", view: "entity-detail"}, {pattern: "/:entityName", view: "entity-list"}]` — the same two-pattern shape `collections` already uses (`panels.tsx:201-204`). Its `render` reads the registry **at render time**, so registering a new entity requires **zero further edits to any file in `apps/admin`**. Cost: exactly one `panels.tsx` edit, ever, made by whoever builds this — not by the app author and not by generated code.
- (B) Make `ADMIN_PANELS` a function and register before `App.tsx` is imported. Rejected: it re-creates the exact import-order fragility `nav.ts:35-46` documents having already been bitten by.
- (C) One panel per entity, contributed dynamically. Requires (B). Same rejection.

**Honest statement of the gap:** the acceptance criterion is satisfiable as **zero per-entity edits**, not as literally zero edits from today's tree. One one-time platform edit is unavoidable given `App.tsx:47`. If the criterion is meant literally-from-today, **it cannot be met and the design does not claim to meet it.**

One consequence of (A) worth pricing: a single `entities` panel yields a single sidebar row ("Content" / "Data"), with entities listed on its index page — not one row per entity. Per-entity nav rows would need per-entity panels, i.e. option (C), i.e. option (B). `buildNav` derives rows from panels only (`manifest/rules.ts:67-94`); there is no other seam.

---

## 7. THE DECISION: replace, wrap, or sit beside Collections

### Answer: **SIT BESIDE**, with one named convergence trigger.

### 7.1 The argument

**REPLACE is not available, and the reason is ownership, not effort.** Collections is not a Jini feature that could be swapped — it is `Zana/apps/admin/src/features/collections/`, a 28-file feature slice in a downstream app, backed by 18 HTTP routes (`lib/api.ts:2650-2685` and the surrounding block, whose header at `:1347-1351` records them as the "Session 5 backend-gap-closure pass"), and it is a **fork of Tovu's live product code** — `Tovu/apps/admin/src/features/collections/Collections.tsx` is its sibling. Replacing it means either (a) editing Tovu's shipping admin, which the mission forbids outright, or (b) forking Zana's copy away from Tovu's and owning the divergence forever. Both are large; neither is what "design a port" asked for.

**WRAP is the seductive answer and it is the wrong one.** Wrapping means implementing `AdminEntityPort` over `api.listEntries`/`createEntry`/`updateEntry` so every entity becomes a content type. It is genuinely appealing — the CRUD lines up nearly one-to-one, and it would let one adapter serve both screens. It fails on four specifics, each `Confirmed`:

1. **The envelope is a CMS entry, not an entity.** `AdminEntry` (`lib/api.ts:1376-1388`) hard-codes `workspaceId`, `slug`, `status: draft|published|unpublished`, `title`, `bodyJson`, `publishedAt`. A `Recipe` must invent a slug, invent a publication status, and leave `bodyJson` null. That is not a wrapper; that is the same force-fitting that made the spike's `Author → AdminMember` mapping lossy (`authors-port.adapter.ts:47-48` — "`AdminMember.status` has no 'author' concept").
2. **The fields live behind a namespaced envelope.** `validateFieldsAgainstSchema` (`field-validation.ts:79-94`) requires `{ext: {site: {…}}}` and rejects a flat payload as a distinct envelope violation. Every wrapped read and write pays an unwrap/rewrap, and the `owner` namespace becomes a thing every adapter must know about.
3. **There is no pagination to wrap.** §1.3. A wrapper would have to fetch every row and slice in memory — precisely the anti-pattern `entries/list.ts:9-13` records an audit finding against.
4. **A wrapper inherits the multi-tenant `workspaceId` requirement.** Every content type is workspace-scoped (`ContentTypeRecord.workspaceId`, `types.ts:48`; the index name folds a workspace segment, `index-provisioning.ts:112-127`). A vibecoded single-tenant Recipes app has no workspace, and would have to fabricate one — which is **exactly the shim the spike already had to write** (`wire-into-members-screen.hooks.ts:33`, `const DUMMY_WORKSPACE_ID = "dummy-recipes-app"`). Building the generic port on top of Collections guarantees that shim becomes permanent and universal instead of a spike artifact.

**SIT BESIDE is what the evidence supports.** The two systems answer different questions. Collections answers *"the operator defines a schema at runtime, the platform stores it, and rows are CMS content in a workspace."* The entity port answers *"the app already has a schema in its own code and its own store, and wants an admin over it."* The dummy Recipes app is the second question: `data.ts` holds plain arrays with no workspace, no slug, and no publication state.

### 7.2 What it costs to be wrong

**If SIT BESIDE is wrong**, the cost is two generic entity systems in one admin — one more disconnected pair, which is the deeper problem the mission correctly identified. Concretely: two field-kind enums that must be widened in lockstep, two dynamic field-control maps, two list screens, and an operator who can define a "Recipe" content type in Collections and see a *different* Recipes screen from the registered entity port. **That is a bad outcome and the design must not pretend otherwise.**

**If WRAP had been right and I chose SIT BESIDE**, the cost is the duplicated rendering layer above — recoverable, because §5's controls are extracted from Collections' existing ones and can be re-merged.

**If SIT BESIDE had been right and WRAP were chosen**, the cost is a permanent fabricated `workspaceId`, a fabricated slug, and a fabricated publication status on every entity in every vibecoded app forever — a contract the platform cannot walk back once apps depend on it. **The failure is asymmetric, and that asymmetry is the decisive argument**: SIT BESIDE's mistake is duplication (expensive, reversible); WRAP's mistake is a wrong public contract (cheap-looking, irreversible).

### 7.3 The convergence trigger, stated now so it is not forgotten

Collections should be **re-implemented on top of `AdminEntityPort`** — a Collections-backed adapter whose descriptor is derived from `AdminContentType.fields` — at the moment either of these is true:

1. The generic entity screen and `CollectionEntryEditor` both need the same third field kind. Two kinds is coincidence; three is a shared vocabulary living in two places.
2. Collections needs pagination. Building it twice is the point at which SIT BESIDE has demonstrably failed.

Until then, the duplication is one dynamic-field map and one list screen, and merging later is cheaper than fabricating a contract now. **This trigger belongs in the ADR, not in a comment.**

---

## 8. Avoiding failure 3 — the package-vs-consumer divergence

The spike's sharpest finding (`wire-into-members-screen.hooks.ts:7-31`) is that a correct adapter against the *real* port still needed a shim, because the screen was built against a lookalike. Two divergences: envelope wrapping (`{members}` vs bare) and an extra required `workspaceId` (`lib/api.ts:1024` vs `ports/members.ts:18`).

Both have the same root cause, and it is nameable: **`lib/api.ts` mirrors Tovu's HTTP response envelopes, and the screens consume `lib/api.ts`, so the transport shape reached the port.** Four mitigations, in descending order of how much they actually help:

**8.1 Bare returns, never envelopes — and say why in the type.** `AdminEntityPort` returns `AdminEntityPage<Row>` and `Row`, never `{items}`/`{entity}`. `AdminEntityPage` is not an envelope: `nextCursor` and `total` are pagination state that has nowhere else to live. The distinction goes in the doc comment, because "no envelopes" without it invites someone to read `AdminEntityPage` as a counterexample and re-open the door.

**8.2 No host-specific field may appear on a generic row.** `workspaceId` is the canonical violation. The rule: if a field cannot be produced by an app with no database, it does not belong on the port. `Confirmed` that this is exactly what broke: `toLocalMember` (`wire-into-members-screen.hooks.ts:35-37`) had to invent one. Multi-tenancy is the adapter's business, held in its closure, invisible to the port.

**8.3 The screen must consume the package type — enforced by a test, not by discipline.** This is the only mitigation with teeth, and it is the one the Members screen lacks. A test in `apps/admin` that assigns a package-typed port to the screen's hook parameter and fails to compile on divergence:

```ts
// If this stops compiling, the screen has drifted from the package's port. That is the bug.
const _contract: Parameters<typeof useEntityList>[0]["port"] = {} as AdminEntityPort<AnyDescriptor>;
```

`Inferred`: had this test existed for Members, the `workspaceId` and envelope divergences would have been caught at the commit that introduced them rather than by a spike months later.

**8.4 Do not fork the kind enum a fourth time.** §1.2 shows three forks already. The admin-side `AdminEntityField["kind"]` must be defined once in `@jini-ai/admin/core` and imported by the screen — never re-declared in `lib/api.ts`. **This is the one rule most likely to be broken by accident**, because `lib/api.ts` is where every other type in that app lives, and adding it there will feel natural to whoever implements this.

---

## 9. The acceptance test, walked through

> The dummy Recipes app — including `Recipe` and its relation to `Author` — rendering in a real admin screen at `:5373`, with no per-entity hand-written screen and zero `panels.tsx` edits.

| Step | Artifact | Status |
|---|---|---|
| 1 | `authorDescriptor`, `recipeDescriptor` with `author_id: {kind: "relation", target: "author"}` and `ingredients: {kind: "json"}` | **Compiles today** — §12 |
| 2 | `authorsPort`, `recipesPort` — 4 methods each, ~15 lines | **Compiles today** — §12 |
| 3 | `createAdminEntityRegistry({author, recipe})` | **Compiles today** — §12 |
| 4 | `EntityList` renders both from descriptors alone, relation column resolving `author_id` → Priya Nair | **Compiles today** against the real `DataTable` — §12 |
| 5 | `EntityDetail` with `FIELD_CONTROLS` + relation select + json textarea | Designed (§5.3); not prototyped |
| 6 | One `entities` panel entry in `panels.tsx` | **One one-time edit** — §6.3 |
| 7 | Renders at `:5373/admin/entities/recipe` | Follows from 1-6. Not run. |
| 8 | Zero `panels.tsx` edits **per entity** | Met. Literal zero-from-today: **not met** — §6.3 |

Steps 1-4 are `Confirmed by compilation`. Steps 5-7 are `Inferred` — designed, not executed. Step 8 is a stated partial miss.

Note that steps 1-7 require **none** of §3.4. The `index-provisioning.ts` change is needed only when entities are persisted through the CMS with queryable indexes — which, per §1.4, no production path does today. **The admin-side design and the cms-side spec can and should ship in that order.**

---

## 10. What makes me doubt this — read this section first

### 10.1 The port does not deliver the thing the bet promised

The bet is "a vibecoded app implements Jini's admin ports and inherits an admin for free." This design lets a vibecoded app implement one port and inherit a **list and an edit form**. That is real and it is the correct next increment. It is not an admin. The 32 feature folders in `apps/admin` — Media, Menus, SEO, Redirects, Forms, Analytics, Deployment, Recovery — remain unreachable to any app that is not Tovu, because **they are not in the package** (§0). A generic entity port makes the free-admin claim *less* false; it does not make it true. Anyone reading this design as "the bet now works" has misread it.

### 10.2 The registry's variance problem is real, and it costs one cast

`Confirmed by compilation`: `AdminEntityPort<SpecificDescriptor>` is **not** assignable to `AdminEntityPort<AdminEntityDescriptor>`, because `create`/`update` are contravariant in the row type. The generic screen therefore consumes an *erased* shape (`Record<string, unknown> & {id: string}`), reached through exactly one `as unknown as` in one function. It is isolated and it is sound in the direction that matters, but it is a hole: an adapter that lies about its own descriptor produces rows the screen renders wrongly, and nothing catches it. Same trust boundary as every existing port — but the existing ports are fixed-shape, so their trust boundary is narrower. **A runtime descriptor-conformance check in dev builds would close it; it is not in this design and should be.**

### 10.3 `relation` has no referential integrity anywhere

Per §3.5(a), a `relation` is an opaque TEXT id. Nothing validates that `recipe.author_id` names a real author — not `conformsToKind` (`field-validation.ts:29-31` commits the module to having no I/O), not the port, not the screen. A deleted author leaves dangling references that render as raw ids. **This is a genuine weakness in a feature whose entire purpose is the relation**, and the design should not be read as having solved relations — it has solved *displaying* them.

### 10.4 The `titleField` contract is unenforceable in the type system

`titleField: string` cannot be constrained to "a `text` field on this same descriptor" without a much heavier conditional type, and the relation picker's entire usefulness depends on it. A typo yields a picker showing `undefined` for every row. Runtime validation in `createAdminEntityRegistry` is the fix and it should be in the first implementation, not deferred.

### 10.5 Concurrent edits to Jini make the additive-only guarantee harder than it looks

During this very session, `Jini/packages/admin/src/core/index.ts` and `core/ports/index.ts` changed on disk (another session adding `AdminMenuContentTarget`). Both are files this design must append to. That is not a design flaw, but it means the implementation pass must re-read both immediately before editing, and it means the "additive only, Tovu consumes this live" constraint has a coordination cost that is not visible in the diff.

### 10.6 What I could not verify

- **`content-types/agent-tools.ts`** — whether it restates the kind enum in a JSON Schema. `UNVERIFIED`; §3.4 Change 8 flags it as a required pre-check.
- **Nothing was run in a browser.** No screen was rendered at `:5373`. Steps 5-7 of §9 are design, not observation.
- **`Zana/apps/admin/src/lib/api.ts`'s 18 collections routes were not traced to their server handlers.** The route shapes are read from the client (`api.ts:2650-2685`); the server side is `UNVERIFIED`.
- **Whether Tovu's `apps/website` has an exhaustive consumer of `ContentTypeFieldKind`.** I found no `Record<ContentTypeFieldKind, …>` and no `switch` on it (grep across `apps/website/src` and `server`), but grep is not proof of absence for a union consumed structurally.

---

## 11. Delivery slices

| # | Slice | Depends on | Parallel with |
|---|---|---|---|
| 1 | `ports/entities.ts` — descriptor, row derivation, port, page/query types. Additive exports. | — | 2 |
| 2 | `createAdminEntityRegistry` + `eraseEntityPort` + runtime `titleField`/`target` validation (§10.4) | — | 1 |
| 3 | `EntityList` + cursor pager, in `apps/admin` | 1, 2 | 4 |
| 4 | `EntityDetail` + `FIELD_CONTROLS` extended with relation select and json textarea | 1, 2 | 3 |
| 5 | The single `entities` panel entry (§6.3) | 3, 4 | — |
| 6 | Contract test: screen hook consumes the package port type (§8.3) | 1, 3, 4 | — |
| 7 | **Separate, separately reviewed:** §3.4 Changes 1-9 to `@jini-ai/cms` | none of the above | — |

Slice 7 is deliberately last and deliberately detachable. Slices 1-6 satisfy the acceptance test on their own (§9).

---

## 12. Prototype artifacts — DELETE AFTER REVIEW

Two throwaway files were written under `Zana/apps/admin/src/dummy-recipes-app/proto/`, as the mission permits, to test hypotheses rather than assert them:

- `entity-port.proto.ts` — the descriptor, row derivation, port, registry, both dummy-app entities including the `relation` and the `json` array, and the erasure step.
- `EntityList.proto.tsx` — the descriptor-driven list against the **real** `DataTable` from `@jini-ai/admin/react`, with a relation column and an out-of-table pager.

**Result** (`cd Zana/apps/admin && npx tsc --noEmit`): exactly the three known baseline errors — `AssistantDock.hooks.tsx(1231,50)`, `EmbedInsertControl.tsx(72,50)`, `WidgetPickerDialog.tsx(53,50)`. **No fourth error.** The type-level design compiles under `strict: true` against the real package.

Nothing in `Jini/` or `Tovu/` was modified. No build was run in Jini. Nothing was committed.

---

## 13. Corrections and late findings (added after first review pass)

Four of these **correct §2-§8 above**; read them as overriding, not supplementing. The rest are failure modes the §9 acceptance test cannot detect by construction.

### 13.1 CORRECTION — the identifier grammar must NOT apply to the admin descriptor

§2.1 states the descriptor `name` is gated by `^[a-z][a-z0-9_]{0,63}$` (`index-provisioning.ts:43`). Applied to **field** names, that grammar rejects camelCase — and the dummy app's fields are `authorId`, `joinedAt`, `createdAt` (`dummy-recipes-app/data.ts:20,30,31`). `Confirmed`: uppercase fails the regex.

The §12 prototype quietly renamed them to `author_id`, `joined_at`, `created_at` and I did not flag it. **That is a translation layer smuggled into the design** — the same class of unearned mapping the spike's `toLocalMember` shim was criticised for (`wire-into-members-screen.hooks.ts:20-24`).

Corrected rule: the grammar gate belongs **only** to the cms-persisted path (§3.4), where it is load-bearing for DDL identity. The admin-side `AdminEntityDescriptor` must accept whatever field names the app already has, camelCase included. Where an entity is *also* persisted as a content type, the adapter — not the descriptor — owns the name mapping and declares it. An app should never rename its own fields to get an admin.

### 13.2 CORRECTION — `case "json": return true` fails open

§3.4 Change 6 specifies `conformsToKind` returning unconditional `true` for `json`. That accepts values that are not JSON-serialisable — functions, `BigInt`, `undefined`, circular references — which then throw or silently drop at the `JSON.stringify` boundary, downstream of the validator whose job was to catch them. A validator that accepts everything is not a validator.

Corrected arm: recursively verify the value is a JSON value (null, boolean, number **finite**, string, array, plain object), with a depth/node bound in the same spirit as `MAX_FIELD_DEFS` (`field-defs.ts:62`). Storage-only means "not indexed", not "not checked".

### 13.3 CORRECTION — the §8.3 contract test fails open in the direction that matters

I proposed:

```ts
const _contract: Parameters<typeof useEntityList>[0]["port"] = {} as AdminEntityPort<AnyDescriptor>;
```

It catches the historical Members bug (screen requires *more* than the port supplies — the `workspaceId` case). It does **not** catch the mechanism that actually produced that bug: the screen declaring its own local lookalike type. Whoever introduces a local `EntityPort` will write the contract test against the local type, and it will pass forever.

Corrected mitigation, in order of strength:

1. **Structural, not a test: the screen has no local port type to drift.** `useEntityList` imports `AdminEntityPort` from `@jini-ai/admin/core` and there is nothing else to declare. This is the only mitigation that cannot be defeated by the person causing the drift.
2. A lint rule forbidding any type named `*Port` in `features/entities/` — a grep-shaped guard, weak but not circular.
3. The assignability test, retained as a smell detector, understood as *not* an enforcement.

**Do not ship (3) alone believing it is a guard.** It is the shape of a validator that passes because it is checking the wrong thing.

### 13.4 The acceptance test cannot catch client-side sort over a server-paginated list

`Confirmed`: `DataTable.tsx:185-191` — `sortedTableRows(props.rows, props.columns, props.sort)` does `[...rows].sort(...)` over **the rows it was handed**. Sorting is client-side, per render, over the current page only.

Combined with §4's cursor pagination, clicking a sort header sorts the visible 25 rows and nothing else. **With a single page — which is every state the dummy Recipes app can reach, at 4 recipes and 3 authors — page-order and global-order are identical, so the feature looks correct.** At two pages it is silently wrong: every value on screen is right and the ordering is meaningless. No value-comparison test detects it.

Required resolution before any sort control ships:

- Sort is a **server** concern: `AdminEntityListQuery.sort` goes to the adapter, `onSortChange` refetches from a null cursor, and **no column supplies `DataTableColumn.sort`** — so `DataTable` renders plain headers and never sorts anything (`DataTable.tsx:188`, `if (!sort || !activeColumn?.sort) return rows`).
- The generic screen must therefore never populate `column.sort`. That is a one-line omission that is very easy to add back "for free" later, so it needs a comment saying why it is absent, not just an absence.

### 13.5 Sorting a `relation` column sorts by foreign id

Even with 13.4 fixed: `sort: {field: "authorId"}` orders by the stored id, while the column displays the target's title (§5.3). Rows appear in an order with no relationship to what the reader sees. Same signature as 13.4 — all values correct, order meaningless, invisible at three authors.

Resolution: relation columns are **not sortable** unless the adapter can sort by the target's `titleField`, which requires a join the port has no way to express. Recommend marking relation columns non-sortable in the first implementation and stating the join limitation, rather than offering a control that produces nonsense.

### 13.6 The `queryable` contract is advisory, and `queryable` is currently decorative

§4 makes it a *contract obligation* that adapters reject filters on non-queryable fields and that the screen only offers controls for `queryable === true`. Nothing enforces either. An in-memory adapter — every vibecoded app's first adapter, and the dummy app's — filters anything happily, so the acceptance test passes on a filter that is a full scan in production. Compounded by §1.4: the index provisioner is a no-op in production, so `queryable: true` provisions nothing today either. **A field marked queryable is currently indexed nowhere, and a field marked non-queryable is currently filterable anyway.** Both halves of the flag are inert. State this in the port's doc comment or someone will reasonably assume it means something.

### 13.7 Cursor pagination is forward-only, and the design never says so

`AdminEntityPage` carries `nextCursor` and no `prevCursor`. There is no "Previous". At four recipes this never surfaces. It is a deliberate, defensible choice (keyset pagination backwards needs a reversed comparator the port does not express) but it is currently an accident, not a decision. Either add `prevCursor` or write down that back-navigation is out of scope.

### 13.8 Not previously reported

- **`AdminPanel.permissions` is affordance-only** (`manifest/types.ts:153-162`, explicit: "can only show or hide a control; it cannot grant or block the underlying operation"). The generic entity screen inherits this. An entity port has no per-operation authorization seam at all — no `canCreate`/`canDelete`. Every existing port has the same gap, so this is consistent rather than a regression, but a generic CRUD surface over arbitrary app data is where it starts to matter.
- **`createAdminClient` reserves the key `transport`** and throws on it (`http.ts:120`). `createAdminEntityRegistry` should reserve nothing, or reserve deliberately — an entity legitimately named `transport` is not absurd. Worth one line either way.
- **No entity-name collision risk with panel ids**, because entities live under one panel's `/:entityName` space (§6.3(A)) rather than claiming top-level segments. This is a real benefit of option (A) I did not credit it with.
- **`Jini/packages/cms/src/content-types/agent-tools.ts` remains unread** (§3.4 Change 8) — still `UNVERIFIED` whether it restates the kind enum in a JSON Schema.
