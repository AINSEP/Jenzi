# Handoff — session `zana-c8` → `zana-87`

Supersedes `00-SESSION-HANDOFF.md` where they conflict. Read that one first for
product background (§1–§4, §6–§9 still hold); this file carries what changed.

**Nothing was committed. Nothing was built. `Tovu/` is byte-identical to HEAD — the token
migration was applied, found to regress a shipped control, and REVERTED.**

---

## 1. THE FIRST THING TO DO

**Zana is still not a git repo.** No `.git`. A full day of work — a new Jini package,
14 analysis docs, the ported admin — exists only as loose files on one Mac that hit
load 721 today. This is the cheapest fix on the list and the only item that can erase
everything. Leona was asked twice and hasn't answered; ask again.

Jini has the mirror problem: uncommitted work from several sessions, including a
`pnpm-lock.yaml` that **interleaves** another session's `better-sqlite3` 11→13 upgrade
with vibecoding test deps. **Do not hand-split it** — it lands as one commit describing
both.

## 2. Open decisions for Leona

| # | Decision | Detail |
|---|---|---|
| 1 | **Tovu migration: 4 real diffs** | `--fg-1` 24%→16% (8 hover sites, contradicts Tovu's own comment); **`--fg-3` 34%→53%, the only contrast *reduction*** (2 sites, still above AA); `--radius-md` 8→11px; all `--jini-*` warm→cool re-skin |
| 2 | **"System" appearance on a dark OS** | Settings panel used to go dark inside a light admin (a mismatch). Now stays light. Consistent — but removes the only dark UI "System" could produce |
| 3 | **RemixIcon default-flip** | Recommendation: **don't**. `11-remixicon-default-flip-proposal.md` |
| 4 | **`AppearanceTheme` widening** | The real dark-mode fix spans two repos: widen the type to include `'system'` and stamp it, *then* gate `tabbed-dialog.css:70`, *then* change `resolveDialogDataTheme`. Steps 1–2 must land together or Tovu's Settings control regresses |
| 5 | **Sandbox port at Stage 5a** | Recommended, has a deadline. Take the port even with an unisolated first driver |

**Decided already:** `@jini-ai/admin` will **not** ship screens (Leona). Tovu token
migration **approved** (Leona, directly, and confirmed independently to `tovu-07`).

## 3. What shipped

**New: `@jini-ai/tokens@0.1.0`** (`Jini/packages/tokens`, untracked). Contract + alias
layer + two brand themes + a `validateTheme`/`flattenTheme` validator. Built once,
reviewed adversarially, and **all findings fixed** — but see §5, the coverage number is void.

**Tovu — REVERTED. Do not re-apply without the §2/#4 two-repo fix.** The migration was
applied, fully verified, and then backed out because it regresses a shipped control.
`styles.css` shows no diff vs HEAD; the symlink is removed; the dev server is down.

**The regression, measured at the call site (not inferred from a token dump):** with
appearance set to **"System"** on a dark OS, Tovu's Settings dialog renders **dark** today
(`--jini-bg-panel: #222120`, panel `rgb(34,33,32)`). Migrated, it renders **light**
(`#ffffff`) — collapsing "System" into behaving identically to "Light". Cause:
`tabbed-dialog.css:70`'s ungated media query is **load-bearing** for that control, and
`tokens.css`'s `[data-theme='system']` gate is unreachable because nothing in the Jini
stack emits that attribute value.

Everything else about the migration passed: 318 files / 4931 tests, typecheck identical to
baseline, six-state capture, zero unresolvable tokens. The patch and captures are preserved
in the session scratchpad. **It is one two-repo fix away from landing.**

**Zana** — `apps/admin/src/styles.css` migrated the same way. Runs at :5373.

**Jini bug batch** — `cms/README.md` and `tovu-learnings.md` item 7 corrected;
RemixIcon hardened additively (+10 tests); **`menus.ts` gained a comment and nothing else**
(see §4); `index-provisioning.ts` field-kind widening shipped with a security assessment.

**Docs written:** `09-design-token-package.md` (§7 = the post-mortem), `09-generic-entity-port-design.md`,
`10-vibecode-internals-claude.md`, `11-remixicon-default-flip-proposal.md`,
`12-server-reuse-plan.md` (737 lines — **read this before any server work**),
`13-comment-invariants-practice.md`.

## 4. Premises that turned out false — do not re-inherit them

Every significant error today was an inherited premise, not a coding mistake.

- **"Neither `@jini-ai/admin` nor `ui` has a token layer."** `ui` **has** one (`--jini-*`,
  27 props). It was two layers not knowing about each other. Made `--jini-*` a constraint, not a choice.
- **"Zana is the second host `ports/menus.ts` was waiting for."** No. The trigger is a second
  host needing a *fifth kind*. Zana is a **fork** of Tovu — `api.ts:1046-1053` is byte-identical.
  *"Two copies of one design are one data point."*
- **"`tabbed-dialog.css`'s ungated media query is a latent hazard."** It is **load-bearing** —
  Tovu's "System" option works *because* of it.
- **"The `.media-providers-panel` rule creates a `var()` cycle."** It does not. A cycle needs both
  declarations on the *same element*. Deleting it was right; calling it mandatory was wrong.
- **"`tokens.css` gates on `data-theme='system'`, matching existing vocabulary."** Nothing in the
  Jini stack can emit that attribute. The block is currently **dead code**.
- **`--r-md` / `--fg-1` / `--fg-3`** were each miscalled by multiple sessions. See §7.9 of `09-`.
- **"The migration deleted `--fg-1`."** False, and wrong *by construction*: I grepped the product
  file for a token the migration had moved into the package. **Grepping the product file for a
  migrated token will always return nothing** — that's what the migration does, to all 54
  non-local properties. Verified: the package declares it (`dist/aliases/admin.css:49`) and it
  resolves at the call site. Meanwhile `--fg-3` **is** genuinely dropped in the current live
  file, surviving only on its `var(--fg-3, var(--fg-2))` fallback — the migration was fixing that.

**The generalizable check, now done once and worth reusing:** 61 properties live in the deletion
range; **55 are referenced bare with no fallback, across ~1,400 call sites** — `--border` (119),
`--surface-2` (87), `--space-3` (86), `--muted` (83), `--fg-2` (82). All 55 resolved
post-migration, both OS schemes, zero failures. Only 10 are referenced defensively with a
fallback. Full list in the session scratchpad as `barelist.txt`.

## 5. Landmines

- **Coverage figures measured during the load-613 window are VOID** — discard, never adjust.
  **`@jini-ai/tokens` HAS now been re-measured on a quiet box** (load 7.62, zero other test
  processes, 2026-09-05 13:34): **65 tests / 4 files, 100% stmts, 96.66% branch, 100% funcs,
  100% lines.** Passes its own 98/95/98/98 gate. The earlier 100/97.53/100/100 figure (and its
  30-test count) is superseded — the fix pass more than doubled the suite. Uncovered branches:
  `contract.ts:116,150,163,166,450`.
- **`packages/tokens` is not in `pnpm-lock.yaml`.** CI `--frozen-lockfile` fails.
- **Machine cap: ~3 test-running agents across ALL sessions.** State it in every dispatch prompt —
  test load is invisible from the coordinator's seat. Session identity is deterministic:
  `cc-socks/<pid>.sock`; the filename IS the pid.
- **`grep` here is ugrep.** A `--` before the pattern turns later `--include`/`--exclude-dir` into
  file operands. Searches reach `dist/`, `dist-debug/`, `.vite/`, `coverage/` by default.
  macOS `grep -E` has no `\s`. Line-anchored patterns miss `styles.css:124` (four decls on one line).
- **Playwright defaults to `prefers-color-scheme: light`** regardless of the real OS. Use
  `emulateMedia({colorScheme:'dark'})` — a real bug hid behind this twice.
- **Agents die around 470–500k tokens.** Reports truncate; ask for the tail in isolation.
- Killed an orphan vite on **:5173** serving the deleted `app-chassis/`. Zana uses **5273/5373**.

## 6. The queue

1. **Generic entity port + registration API — BUILT AND PASSING.** Verified in a browser at
   `:5373/admin/entities`: both dummy entities render from descriptors, the `Recipe → Author`
   relation resolves to names, pagination/create/update/delete round-trip, **one** `panels.tsx`
   edit (the platform entry, as designed). 287/287 package tests, `@jini-ai/admin` tsc clean,
   Zana at exactly its 3 baseline errors. Jini changes are **purely additive** (26 and 17 lines
   added, 0 deleted). No screens shipped in the package, per Leona.

   **BEFORE EXTENDING IT, READ `15-entity-port-passing-but-wrong.md`** — 12 traps that pass the
   acceptance test, 6 of them LANDMINEs, found during the build. The headline is not any single
   trap but this: **the acceptance test has blind spots by construction.** It exercises only the
   field kinds the dummy Recipes app happens to use, so anything touching another kind is
   unverified *and will look verified*. Item G (a required boolean cannot be saved as `false`)
   was found by reasoning, not observation, because Recipes has no boolean field.

   Landmine L is **already cleared by this session**: `dummy-recipes-app/proto/` was a fourth
   fork of the entity types, verified unreferenced and deleted; typecheck still at 3 baseline
   errors. The other 5 landmines are documented, fixed in the shipped code, and carry
   "for the next builder" notes explaining what re-opens them.
2. **Server: Stage 1** — `createLocalNodeDaemon` boots, `/health` returns 200. One call.
   Then Stage 2 deletes `apps/studio/src/data/agents.ts` (a fetch replacing a literal; no type
   change needed).
3. **Retire `Zana/packages/{core,db,ai}` + `apps/daemon`** — 558 LOC vs Jini's equivalents.
   Record it as *adopting* `ports.ts`'s "rigid core, flexible edges" thesis, or it gets re-invented.
4. Re-measure `@jini-ai/tokens` coverage on a quiet box. Lockfile. `--fg-1` design call.
5. Stale identity: `@app-chassis/*` and `@chassis/*` names survive though the folder is gone;
   `README.md` still opens "# app-chassis (working name)". No LICENSE file (Tovu and Jini are
   both Apache-2.0, so the port is fine — but attribution is required).
6. Lower: restore admin's dropped test suites (~30 features, multi-day).

## 7. Coordination

`tovu-6a`, `tovu-07`, `tovu-30` are live in Tovu and have been accurate and rigorous.
**They will not act on a relayed approval** — correctly. Get Leona to state approvals where
they can see them. `tovu-07` holds `apps/admin` and asked to be pinged immediately before
any edit there. `zana-fb` has closed.
