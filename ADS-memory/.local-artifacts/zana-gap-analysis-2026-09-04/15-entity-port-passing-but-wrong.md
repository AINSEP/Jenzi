# Generic Entity Port — Traps That Pass the Acceptance Test

- **Agent:** Programmer (persona loaded: `AI-Dev-Shop/agents/programmer/skills.md` v1.6.0)
- **Date:** 2026-09-05
- **Scope:** Faults found while building `AdminEntityPort`, the registry, and the generic screens — each one of which would have let the acceptance test pass green.

## What this file is

Twelve traps found during the first build of the generic entity port. Every one of them **passes the acceptance test** ("the dummy Recipes app, including `Recipe` and its relation to `Author`, rendering in a real admin screen at :5373 with no per-entity screen"). They are written for whoever extends this port next.

These are **in addition to** the four the design author found in their own design (`09-generic-entity-port-design.md` §13.1–13.4). Those four are handled in the shipped code.

Each item states how it was found: **observed** (it actually happened in a browser or a test) or **reasoned** (derived from the code; the acceptance test cannot reach it). Items marked **LANDMINE** are the ones most likely to be reintroduced by the next person, usually because the wrong version looks tidier than the right one.

---

## Read this before trusting a green acceptance run

**The acceptance test has blind spots by construction.** It can only exercise the field kinds the dummy Recipes app happens to declare. Everything about this port that touches a kind Recipes does not use is **unverified, and will look verified** — the run is green either way, because there is no row on screen that could be wrong.

Field kinds the acceptance test **does** exercise:

| Kind | Where |
|---|---|
| `text` | `Author.name`, `Author.email`, `Author.bio`, `Recipe.title` |
| `datetime` | `Author.joinedAt`, `Recipe.createdAt` |
| `relation` | `Recipe.authorId` → `author` |
| `json` | `Recipe.ingredients` |

Field kinds it **does not** exercise at all:

| Kind | Status |
|---|---|
| `integer` | Declared in the port, no descriptor uses it. Control, conformance check, and comparator are unit-tested only. |
| `real` | Same. |
| `boolean` | Same — and this is where item **G** lives. |
| `media`, `enum` | Not in the port. Deliberately deferred by the design (§3.1, §3.3). |

Other paths the acceptance test cannot reach, because the dummy app never produces them:

- **`remove` absent.** `createInMemoryEntityPort` always defines `remove`, so "an entity that cannot be deleted renders no delete affordance" is never seen. Only a new adapter that omits it will exercise that branch.
- **`total` absent.** The in-memory adapter always returns `total`, so the "adapter cannot count cheaply" path — and the pager label that must degrade — is never seen. See item **C** for the related `nextCursor` case, which is worse.
- **Two relation fields sharing one target.** `loadRelationIndex` deduplicates targets so two fields pointing at the same entity share one load. Recipes has exactly one relation, so that deduplication never runs.
- **Relation truncation.** `RELATION_OPTION_LIMIT` is 100 and there are three authors, so the bounded-picker warning never appears.
- **Filtering and sorting.** No filter or sort UI ships (see items **J** and **K** for why), so `matchesFilter`, `orderRows`, and every `queryable` rejection path are unit-tested only — never browser-tested.
- **Page-size caps.** `MAX_ENTITY_PAGE_SIZE` / `MAX_LIMIT` are never reached.

Two of the twelve items below (**G** and **H**) share a shape worth naming on its own: **a bug the author cannot see from where they are standing.** G is invisible because the test data has no boolean; H is invisible to anyone whose machine is set to UTC. Neither produces a failing anything. Both were found by reading, not by running.

---

## A. `agentHandle` imposes an identifier grammar after all — and §13.1's correction feeds app-chosen names straight into it — **LANDMINE**

*Found: observed (white screen on first editor load).*

§13.1 is right that the descriptor must accept `authorId`; forcing `author_id` would be a smuggled translation layer. What it did not notice: these screens publish `data-agent-*` handles whose grammar is lowercase-words-joined-by-hyphens, and whose builder **throws** rather than degrading. `EntityDetail` white-screened on first load:

```
invalid element handle "entity-field-authorId": handles are lowercase words joined by single hyphens, and are never CSS selectors
```

The trap is *which screen* breaks. `EntityList` derives handles from row **ids** (`recipe-1` — already valid) via `buildAgentListHandles`, which slugifies and deduplicates. `EntityDetail` derived them from **field names**, which are app-controlled and camelCase by §13.1's own instruction. So the list renders perfectly and the editor is a white screen. Anyone who verifies "the Recipes list renders" and stops has shipped a broken editor.

**Fix:** route field names through the same `buildAgentListHandles` helper.

**For the next builder:** every place a descriptor value (field name, entity name, `titleField`) reaches a platform convention with its own grammar is a repeat of this. **The descriptor is deliberately permissive; the platform is not.** Assume any new `agentHandle(...)` call built from descriptor data is broken until slugified.

---

## B. The registry lookup walks the prototype chain — **LANDMINE**

*Found: reasoned, then observed (probed `constructor`, `__proto__`, `toString` as entity names).*

`registry['constructor']` on a plain object returns `Object` — truthy, and not a port. A screen that trusts the truthiness renders a crash where it should render "unknown entity". Entity names come straight from URL segments, so this is attacker-reachable in the same way panel ids were. `App.tsx`'s own header documents having been bitten by exactly this hazard class for panel ids; the design re-opened it for entity names without noticing.

**Fix:** a frozen null-prototype registry plus `Object.hasOwn` in the accessor — belt and braces, since either alone would do, but the accessor also protects a caller who hands in a plain object literal.

**For the next builder:** if you add a second lookup path into the registry, it must go through `getErasedEntityPort`, not `registry[name]`.

---

## C. An optional `nextCursor` caps every list at one page, silently

*Found: reasoned.*

The design's `AdminEntityPage.nextCursor?: string` means an adapter that simply forgets pagination returns `{ items }` and typechecks. The screen then renders correct rows, a correct-looking pager, and a Next button that is permanently disabled. At 4 recipes that state is indistinguishable from correct **forever**. Same signature as §13.4: every value on screen is right and the thing that is wrong has no visible symptom.

**Fix:** `nextCursor: string | null`, required — matching `AdminFormSubmissionPage`, the package's only other cursor shape, so this also avoids forking pagination per §8.4. `null` is now a decision an adapter has to type out.

---

## D. Naive cache invalidation leaves stale relation titles — **LANDMINE**

*Found: reasoned, then observed (deleted an author, watched the recipe rows flip).*

A relation cell stores `authorId` and displays the **author's name**. So writing an *author* changes what the *recipe* list renders. The natural, tidy-looking key design — invalidate `['entities', 'author']` after writing an author — refreshes the authors list and leaves every recipe row showing the old name until something else happens to evict it. Nobody notices, because the data on screen is plausible.

**Fix:** invalidate the whole `['entities']` subtree on every write; documented in `rules.ts`'s `KEYS`.

**For the next builder:** this looks like an obvious over-invalidation to optimise. It is load-bearing. Narrowing it re-introduces the bug, and the failure mode is a stale name, not an error.

---

## E. Registry key vs `descriptor.name` — two identifiers, no stated relationship

*Found: reasoned.*

`createAdminEntityRegistry({ author: authorsPort })` gives an entity two names, and the design never says which one the URL segment and `relation.target` resolve against. If they may differ, a `relation` can target a `descriptor.name` that is registered under a different key, resolve to nothing, and render every cell as a dangling id — which now looks exactly like legitimately deleted targets.

**Fix:** `createAdminEntityRegistry` rejects `key !== descriptor.name` at composition time, so there is one name.

---

## F. `update` cannot express "clear this field" — **LANDMINE**

*Found: reasoned, then observed (cleared an author's `bio`, confirmed `—` in the list after the fix).*

`update(id, patch: Partial<Omit<Row, 'id'>>)` — patch semantics say an absent key means "leave unchanged". The obvious implementation strips `undefined` before sending (which is *correct* for create, where absence means "not provided"). Applied to update, emptying an optional field becomes a silent no-op: **the operator clears the box, presses Save, the write succeeds, no error appears, and the old value is still there.** Nothing on screen indicates a failure. A successful write that silently discards the change.

**Fix:** send the whole draft on update — the draft *is* the intended state of the row — and filter absences only on create.

**This is a constraint, not a bug to fix in the type.** The port genuinely cannot express "unset": `Partial<T>` under `exactOptionalPropertyTypes: true` forbids `{ bio: undefined }`, so there is no value meaning "clear this" that the patch type will accept. Do not try to solve it by widening the port. The screen resolves it by never relying on absence during an update. If you add a partial-update path, you re-open this.

---

## G. A required boolean cannot be saved as `false` without toggling twice — **invisible to this acceptance test**

*Found: reasoned, by reading `emptyDraft`. Not observable — see below.*

`false` is a checkbox's resting state, but an absent value fails the required check — so an operator who wants `false` and never touches the box is blocked by "Required and still empty", and must tick and untick to satisfy a requirement the unticked box was already expressing.

**The dummy Recipes app has no boolean field, so the acceptance test cannot see this at all.** This is the concrete instance of the blind-spot section at the top of this file: the port supports seven field kinds, the test data uses four, and the three it does not use are unverified while the run is green. Any future fault in `integer`, `real`, or `boolean` handling has exactly this property.

**Fix:** initialise *required* booleans to `false` in `emptyDraft`; optional ones stay absent, because there "unanswered" and "no" are genuinely different and only the descriptor's author knows which the row means.

---

## H. The `datetime` control, if copied from `CollectionEntryEditor`

*Found: reasoned, before writing the control.*

That editor feeds a full ISO-8601 string (`2026-01-15T00:00:00.000Z`) straight into `<input type="datetime-local">`, which requires `YYYY-MM-DDTHH:mm` and renders **blank** for anything else. Copying it would have meant: every timestamp appears empty on load, the field reads as "not filled in", and saving writes that emptiness to a required field — while the list column continued rendering the stored value correctly the whole time.

**Fix:** convert explicitly; read and write as UTC; label the control `(UTC)`.

**Why not local time.** Converting to the viewer's local zone round-trips an instant through two conversions and shifts it whenever the two disagree about DST. That is **invisible to anyone whose machine is set to UTC and corrupting for everyone else** — the same shape as item G: a bug the author cannot see from where they are standing, which is precisely why it ships.

---

## I. `.then()` on `mutate` re-opens the unhandled-rejection hole `fetch-query`'s contract closes

*Found: reasoned, from `fetch-query/types.ts`'s own doc comment.*

`MutationResult.mutate`'s doc explicitly guarantees that *discarding* the promise is safe because it already carries a rejection handler. Chaining `.then()` onto it builds a **new** promise, and that one has no handler — so a failed save surfaces both in the UI and as an `unhandledrejection`.

**Fix:** an explicit `.catch(() => undefined)` on both `save` and `remove`, with a comment saying the error is already on screen via `mutation.error`.

---

## J. The sort trap has a second form the design doesn't name — **LANDMINE**

*Found: reasoned, while implementing §13.4's instruction.*

§13.4 says never populate `DataTableColumn.sort`, and the shipped code does not. But there is a variant that looks like the clever way to have both: supply `sort` with `compare: () => 0`. You get the header button, the caret, and `aria-sort` for free, `onSortChange` can refetch from the server, and `sortedTableRows`' `[...rows].sort(() => 0)` is a no-op — **but only because `Array#sort` is stable**. Correctness then rests on an engine guarantee nothing in the file mentions, and it reads as a deliberate, working design rather than as a hack.

**Fix:** ship no sort affordance at all. The reason is written into both `EntityList.tsx`'s header and the hook's, precisely because the omission has to survive code review. Verified in the rendered DOM: no `<th>` carries a sort button or an `aria-sort` attribute.

**For the next builder:** server-side sort means `AdminEntityListQuery.sort` plus resetting the cursor walk to `null`. It does not mean giving `DataTable` a comparator that returns zero.

---

## K. `queryable` goes inert in the reference adapter — which is the one every app copies

*Found: reasoned, from §13.6's symptom description.*

§13.6 names the symptom (the flag is dead in both directions) but not where it has to be fixed. An in-memory adapter that filters anything happily means a filter that is a full table scan in production looks perfect in development, and the first adapter an app author reads teaches them the wrong contract.

**Fix:** `createInMemoryEntityPort` **throws** on a filter or sort naming a non-queryable field, refuses to sort a `json` field, and refuses to sort a `relation` with a message naming the join limitation (§13.5) rather than ordering by foreign id. It is longer than three lines on purpose, and the file header says why.

---

## L. `proto/` is now a live fourth fork — **LANDMINE**, and was left in place deliberately

*Found: observed (grep for references after shipping the real types).*

`/Users/la/Programming/Zana/apps/admin/src/dummy-recipes-app/proto/entity-port.proto.ts` declares its own `EntityDescriptor`, `EntityPort`, `EntityRegistry` and `ErasedEntityPort` — lookalikes of the types now shipping in `@jini-ai/admin/core`, in the same tree, compiled by the same `tsc`. That is the fourth fork §8.4 warns about, and §13.3's whole point is that no test can defeat someone writing against a local lookalike.

**Fix:** the files are unreferenced (verified); `rm -rf` on that directory is the entire fix. Left in place because they are the design author's files and deleting them was outside the implementation directive.

---

## One non-defect worth knowing

With `onViolation` wired, `eraseEntityPort` allocates a fresh wrapper object per render, because the registry accessor is called during render. Harmless at this scale and browser-verified stable — no refetch loop — but if entity counts or render frequency grow, memoise the erasure rather than the query.
