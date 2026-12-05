# 09 — Shared design tokens: `@jini-ai/tokens`

Extends §7 of `02-tovu-reuse-inventory.md` (the Tovu→Jini promotion table).
Built and proven 2026-09-05. **Nothing under `Tovu/` was modified. Nothing was committed.**

> **STATUS: PARKED — proposal only, pending Leona's decision.**
> Escalated by the Tovu session: re-basing `Tovu/apps/admin/src/styles.css` is an
> architectural change to a live product with an admin makeover in flight.
> The package is built and proven against Zana's admin (§4). **Tovu's side is §6 and is
> not implemented.** `@jini-ai/admin` and `@jini-ai/ui` are at zero footprint — an
> `@jini-ai/admin` CSS entry added before the hold was reverted; the only change in the
> Jini tree is the untracked `packages/tokens/`. Do not wire Tovu without approval.

---

## 1. The finding, corrected

The brief said: *"`@jini-ai/admin` ships zero CSS. Neither it nor `@jini-ai/ui` has a
shared design-token layer."*

Half right, and the wrong half matters.

`@jini-ai/admin` shipping zero CSS is **confirmed** — no `.css` file anywhere under
`packages/admin/`.

But `@jini-ai/ui` **does** have a token layer, and it is already public:

| File | Lines | Role |
|---|---|---|
| `packages/ui/src/features/tabbed-dialog/styles/tabbed-dialog.css` | 406 | Declares ~27 `--jini-*` properties in `:root`, plus dark blocks. Exported as `@jini-ai/ui/tabbed-dialog.css`. |
| `packages/ui/src/features/settings/dialog/styles/settings-dialog.css` | 4,487 | `@import`s the above; resolves every value through those names. Exported as `@jini-ai/ui/settings-dialog.css`. |

So there is not "no token layer" — there are **two token layers that do not know about
each other**, and the proof is in Tovu's own source. `Tovu/apps/admin/src/styles.css`
line 4069 hand-writes a bridge between them:

```css
.media-providers-panel[data-theme="light"] {
  --jini-bg-panel: var(--surface);
  --jini-bg-elevated: var(--surface);
}
```

That rule exists because Jini's dialog defaulted to a warm cream (`#fdfcfa`) that read as
a peach panel on the admin's white page. It is a patch across a seam that should not
exist.

**This strengthens the case and constrains the solution.** `--jini-*` is already shipped,
published CSS. It cannot be renamed. The contract had to adopt those names verbatim.

### Two latent bugs found in the shipped tree

Both are references to properties **nothing declares** (verified after stripping
comments, so these are live code, not prose):

- `settings-dialog.css:1964` — `var(--jini-border-soft, var(--jini-border))`. Survives
  only on its fallback.
- `settings-dialog.css:1618` — documents needing a page-level `--bg` distinct from
  `--bg-panel`. No `--bg` is declared anywhere in Jini.

Also in Tovu's admin: `--fg-1`, `--fg-3`, and `--radius-md` are referenced but never
declared, with no fallback. `--r-md` **is** declared — `--radius-md` looks like a typo.
**Not fixed** (Tovu is read-only for this work); flagging for the Tovu session.

---

## 2. Property breakdown by concern

`Tovu/apps/admin/src/styles.css` declares **67 unique** custom properties (the "~93" in
the brief counts light and dark declarations of the same name separately). By concern:

| Concern | Count | Properties |
|---|---|---|
| Surface / background | 4 | `--bg`, `--surface`, `--surface-2`, `--surface-3` |
| Text | 4 | `--fg`, `--fg-2`, `--muted`, `--faint` |
| Border | 2 | `--border`, `--border-strong` |
| Neutral accent | 5 | `--accent`, `--accent-ink`, `--accent-text`, `--accent-dim`, `--accent-ring` |
| Brand / primary | 5 | `--primary`, `--primary-strong`, `--primary-ink`, `--primary-dim`, `--primary-ring` |
| Link | 2 | `--link`, `--link-ink` |
| Status | 8 | `--ok`, `--ok-bg`, `--ok-solid`, `--ok-solid-ink`, `--danger`, `--danger-bg`, `--warning`, `--warning-bg` |
| Typography — family | 3 | `--font-display`, `--font-ui`, `--font-mono` |
| Typography — size | 7 | `--text-2xs` … `--text-xl` |
| Spacing | 8 | `--space-1` … `--space-8` |
| Radius | 4 | `--r-sm`, `--r-md`, `--r-lg`, `--r-pill` |
| Shadow | 2 | `--shadow-sm`, `--shadow-md` |
| Decorative (product) | 4 | `--border-beam-angle`, `--border-beam-gold-1/2/3` |
| Chat seams (product) | 5 | `--chat-*-seam` ×3, `--chat-sheet-peek`, `--chat-sheet-expanded` |
| Jini bridge (product) | 3 | `--jini-bg-panel`, `--jini-bg-elevated`, `--jini-chat-danger` |
| Component-local | 1 | `--seg-cols` |

**Transition/easing and z-index tokens do not exist in Tovu's admin at all** — the brief's
proposed shape listed both. Adding them is *inventing*, not consolidating. They were
included (Jini has one real `--jini-ease-out` consumer, and Tovu hardcodes `z-index: 100`
in several places), but flagged here as net-new and currently unproven.

### Generic vs. branded

The split is sharper than expected. Of the 67, only **three groups are actually Tovu's
identity**:

- the burnt-orange `--primary*` ramp (`oklch(55.29% .1129 43.4)`),
- the `Space Grotesk` / `DM Sans` / `JetBrains Mono` stack,
- the slightly rounder radius scale (7/11/16px vs. a conventional 6/10/12).

Everything else — a white page, slate borders, a grey text ramp, a 4px spacing scale,
status greens and reds — is what *any* admin would pick. **It is not brand, it is
default.** So those became the contract's neutral defaults, and Tovu's theme file is
**24 declarations**, not 67.

The 9 product-specific properties (border-beam gold, chat seams, `--seg-cols`) were
deliberately **not** promoted. They are one product's implementation details.

---

## 3. What was built

`Jini/packages/tokens` — `@jini-ai/tokens@0.1.0`, following `@jini-ai/protocol`'s package
conventions (exports map, `tsc` build, vitest, coverage gate).

```
src/tokens.css          the contract — every name, neutral defaults, light + dark
src/aliases/admin.css   maps unprefixed --bg/--fg/--space-*/--r-*/--text-* onto it
src/themes/tovu.css     24 declarations
src/themes/zana.css     24 declarations
src/contract.ts         parser + validateTheme  (the rule, as code)
src/flatten.ts          flattenTheme            (snapshot distribution — see §5)
```

**30 tests, 100% statements/functions/lines, 97.5% branches.**

### The naming hazard, recorded

`--accent` and `--primary` **cross** between the two vocabularies:

```
--accent   ->  --jini-neutral-accent   (NOT --jini-accent)
--primary  ->  --jini-accent           (NOT --jini-neutral-accent)
```

In the admin vocabulary `--accent` is a near-black neutral ink and `--primary` is the
brand. In Jini's contract `--jini-accent` is the brand — that is what 4,487 lines of
`settings-dialog.css` already assume. Mapping these by name swaps a product's brand color
with its button ink.

### The rule, enforced rather than documented

`validateTheme` is exported so consumers can gate their own brand files in their own CI.
It reports the two failures that actually break a theme swap:

- **`unknown-property`** — a theme invented a name the contract lacks.
- **`asymmetric-override`** — a theme overrode a color in light but not dark, so the
  toggle silently falls back to the contract default.

This immediately caught a bug in the contract file I had just written
(`--jini-accent-strong` missing from the dark media block), which is the argument for
having it.

---

## 4. One-consumer proof: Zana's admin — **works**

`Zana/apps/admin/src/styles.css`: 4,072 → 3,940 lines. The ~200-line token block became
three `@import`s. **54 of its 60 token declarations now come from the package**; the
6 that remain are the genuinely product-local ones.

Evidence:

- `vite build` succeeds; bare `@jini-ai/tokens/*` specifiers resolve.
- **Static equivalence: 118 resolved values compared before vs. after — 113 identical.**
  Of the 5 differences, 3 are notation only (`#fff` vs `oklch(100% 0 none)`, whitespace
  inside `rgba()`).
- **Live browser:** all 28 probed properties resolve non-empty in light, forced-dark, and
  forced-light. 23 of 28 change on dark toggle; forced-light restores light exactly.
- Console clean — only the 2 known SSE 404s.

### The one real visual change, disclosed

`--shadow-sm` / `--shadow-md` in **dark mode**. Tovu's admin never redefined them for
dark, so it used cool-blue light-mode shadows (`rgba(20,28,45,…)`) on a near-black
surface — effectively invisible. The contract themes them (`rgba(0,0,0,…)`), following
the convention Jini's own `tabbed-dialog.css` already uses.

This is a deliberate call, not an accident. If it is unwanted, pinning it back is six
lines in the theme file — but that would enshrine what looks like a Tovu bug in a shared
contract.

### A cycle found and removed

Zana's copy inherited Tovu's `.media-providers-panel[data-theme="light"]` bridge. With
the alias layer defining `--surface: var(--jini-bg-panel)`, a rule setting
`--jini-bg-panel: var(--surface)` closes a **custom-property cycle** — CSS discards both
and the panel loses its background. Removed from Zana's copy, with the rationale kept in
place. **This is a real hazard for the Tovu migration** and is called out in §6.

---

## 5. The copy-semantics challenge — the proposed shape was half wrong

Tovu's objection: *"themes are COPIED, not inherited, and upgrading has previously
destroyed customized themes."*

**Verified.** `content/themes/<tier>/<id>/tokens.json` is copied to
`sites/<site>/themes/<tier>/<id>/tokens.json` (byte-identical today), with pristine
sources kept under `sites/tovu-com/themes/__original-themes__/` — a mechanism that only
exists because upgrades have overwritten customizations before.

**But these are two different layers, and conflating them would be a mistake:**

| | Site themes (`tokens.json`) | Admin chrome (`styles.css`) |
|---|---|---|
| Owner | End user, per site | Developer, one per product |
| Copies | One per site per theme | One |
| Vocabulary | 14 props: `--bg`, `--accent-fg`, `--font-body`, `--container` | 67 props: `--primary*`, `--space-*`, `--r-*`, `--ok`/`--danger` |
| Upgrade | Must not overwrite customizations | *Should* track the package |

The vocabularies overlap in name (`--bg`, `--surface`, `--fg`, `--accent`) but not in
scope, ownership, or lifecycle. **The copy-destroys-customization lesson comes from the
site-theme layer; the admin chrome has no per-site copies to destroy.** So the
inheritance model is right for the layer this work actually targets.

**Tovu is still right about the general point**, and it matters directly for Zana, which
generates apps that each may want a theme. So the contract now ships **both
distributions**:

- **Inherit** (`@import`) — few themes, engine-owned, should track the package.
- **Snapshot** (`flattenTheme`) — emits a complete standalone stylesheet: every contract
  property written out literally, **no `@import`, no upstream dependency**. Vendor it,
  customize it, nothing reaches in.

The snapshot stamps its contract version in the header, which makes upgrades tractable in
the direction that previously hurt: regenerate and diff, and `validateTheme` reports what
the new contract added and what the copy has invented. **An upgrade becomes a review
instead of an overwrite.** Same contract, two distributions, no fork.

---

## 6. Proposal for Tovu — not implemented, needs Leona's approval

Nothing under `Tovu/` was touched, and `@jini-ai/admin` / `@jini-ai/ui` were left at zero
footprint (an earlier `@jini-ai/admin` CSS entry was **reverted** on the hold — verified
via `git status`; the only change in the Jini tree is the untracked `packages/tokens/`).

**What adoption would cost Tovu**, if it is ever wanted:

1. Delete `styles.css` lines 3–207; add three `@import` lines. ~200 lines removed.
2. **Delete the `.media-providers-panel[data-theme="light"]` bridge (line ~4069).**
   Mandatory, not optional — leaving it in creates the `var()` cycle from §4.
3. Accept the dark-mode shadow change, or pin it in `themes/tovu.css`.
4. Optionally fix `--fg-1` / `--fg-3` / `--radius-md`.

Sequenced follow-up in Jini, **also not done**: `tabbed-dialog.css` still carries its own
`:root` block, duplicating the contract. Deleting it and importing `tokens.css` instead is
mechanical — a shipped test (`shipped-ui-coverage.test.ts`) already asserts the contract
is a superset of everything that file declares — but it changes what Tovu resolves
through its symlinks, so it is held.

**Recommendation:** land the package in Jini now (it is additive and has zero consumers
in Tovu's path), keep Zana as the proving consumer, and treat Tovu's migration as a
separate decision at a moment that suits its in-flight admin makeover.

---

## 7. Independent verification — the migration was HALTED. Read this before adopting.

Two agents were dispatched to attack §3 and §4 rather than confirm them. Both found real
defects. **§4's "provably pixel-identical" claim is falsified.** The Zana migration
remains applied (it is our tree); the Tovu migration was withdrawn before any edit.

### 7.1 BLOCKING — the package silently opts a host into OS dark mode

`tokens.css` ships `@media (prefers-color-scheme: dark)` blocks. **Tovu's admin token
block has none** — it themes only via `:root[data-theme="dark"]`, and
`Tovu/apps/admin/src/SettingsUi.tsx:450` *explicitly documents* not stamping `data-theme`
on `<html>` because doing so would re-theme the entire surface.

Consequence: an operator on a dark-mode OS gets the light admin today **by design**.
After adoption they would get a dark admin they never chose. That is a behavioral
regression wearing a token refactor's clothes, and no amount of value-equivalence
checking would have caught it, because every individual value is correct — it is the
*selector that newly matches* that changes.

`tovu-07` has escalated this to Leona as a standing constraint on any future token
adoption in Tovu, independent of who ships it.

**Unresolved design question:** should the contract theme on `prefers-color-scheme` at
all? Both Tovu and Zana drive theme explicitly. But `@jini-ai/ui`'s `tabbed-dialog.css`
*already* ships the media query, so Jini is currently inconsistent with its own hosts —
which means this is a pre-existing seam the contract surfaced rather than created.

### 7.2 §4's numbers were wrong — and the METHOD was blind by construction

"Wrong number" undersells this. A static resolver cannot see that a variable was never
declared and that a `var(--x, fallback)` was silently doing the work — so §4's method was
incapable of detecting the `--ok-solid` class of change, not merely unlucky. **Resolved-value
comparison requires a real computed-style read in a browser, not a resolver.** That is the
transferable lesson; the count is just its symptom.

**The count:** 14 differences in scope, not 5.

Verified by real `getComputedStyle` in two same-origin iframes (pre- and post-migration
CSS), not by re-deriving my static resolver. 240 comparisons across 60 names × 4 states:
212 identical, 28 differ. Restricted to §4's scope: **106 identical, 14 differ.**

Eleven are notation-only and confirmed harmless. Beyond the known dark-shadow change:

- **`--ok-solid` / `--ok-solid-ink` were EMPTY in light mode before.** All 7 call sites
  took their `var(--ok-solid, var(--ok))` fallback = `oklch(48% 0.12 150)`. They now
  resolve to `oklch(47% 0.12 150)`. Sites: `styles.css:590,595,3732-3733`,
  `source-control.css:99-100`, `access-tokens.css:119`.

No `var()` anywhere in the remaining ~3,900 lines lost its declaration — that part held.

### 7.3 The validator is unsound — `validateTheme` fails OPEN

`contract.ts:170-175` classifies a block as *either* an at-rule wrapper *or* a leaf via
`if (body.includes('{'))`. A block that is both — declarations **plus** a nested rule —
has its own declarations silently dropped, and dropped declarations are invisible to the
`unknown-property` scan:

```
validateTheme(':root { --jini-brand-glow: pink; @media print { --jini-accent: red; } }')
  -> []        // zero violations. The invented property is invisible.
```

CSS nesting is baseline-supported; this is not an exotic input. The same bypass fires on
a brace inside a string (`--q: "{"`). **The one check this package exists to perform
fails open.**

`asymmetric-override` also produces false positives on legal CSS — it builds one flat
union across all blocks and requires every block to declare all of it, so a legitimate
`@media (prefers-contrast: more)` block is rejected. Unusable as a consumer CI gate until
fixed.

The header comment at `contract.ts:130-134` argues a real parser "would be a dependency
and a much larger surface for no gain." **That argument is falsified** — the gain is
soundness of the package's only safety claim. Recommendation accepted: take `postcss`.

### 7.4 What is confirmed and still stands

- The 54-from-package / 6-stay-local split (§4) — independently reproduced exactly.
- The `--accent` ↔ `--primary` crossing (§3) — verified value-for-value against Tovu. It
  is correct and not backwards.
- No orphaned `var()` introduced by the migration.
- `dist/` is byte-identical to `src/`, so the symlinked consumer is not eating a stale build.

### 7.5 Method warnings — this thread produced four wrong answers to one small question

Between three sessions, `--r-md` and `--fg-3` were each reported wrongly more than once.
Causes, all environmental:
1. **`--` before the pattern breaks later flags.** `grep` here is ugrep. `grep -rl --
   "fg-1" apps/admin --include="*.css"` parses `--include=*.css` as a **filename** —
   warns `No such file or directory` on stderr, then searches unfiltered. A/B verified:
   with `--` the results include a `.html` file; without it, only `.css`. **`--include`
   itself works fine.** The trap is reaching for `--` to guard a pattern that starts with
   a dash — which is every CSS custom property, so this will recur here specifically.
2. **Independently of #1, searching `apps`/`packages` reaches `dist/`, `dist-debug/`,
   `.vite/` and `coverage/` by default.** This is what produced a false
   "`--fg-1` declared 3×" — all three hits were built CSS — which would have refuted a
   real bug.
3. macOS `grep -E` does not support `\s`. Use `[[:space:]]`.
4. Line-anchored patterns (`^\s*--name:`) miss mid-line declarations — `styles.css:124`
   packs four onto one line.
5. Enumerate with `find ... -not -path '*/dist*/*' | xargs grep`. Plain `dist` misses
   `dist-debug`, where the false hits lived.

Only #2 and #5 caused the wrong answer; #1 is why the attempt to scope around it failed.

**And the non-environmental one:** a claim that is repeated rather than re-derived stays
wrong. `--fg-3` was called a bug "confirmed by two agents" when that was one original
error plus its relay. The corrected state: `--fg-1` is 8 bare `var(--fg-1)` with no
fallback (real, queued to Leona as a design call); `--fg-3`'s 2 references are both
`var(--fg-3, var(--fg-2))` and degrade cleanly (not a bug).

### 7.6 BLOCKING — the contract re-skins every `@jini-ai/ui` surface, and §3 said it wouldn't

`tokens.css:103-107` states, as a reassurance:

> *"Nothing regresses: `tabbed-dialog.css` declares its own value later in the cascade,
> so it still wins until it is migrated onto this contract."*

**That is false, and it was never measured.** Load order between two `:root` blocks at
equal specificity is decided by the bundler's injection order. Measured live in the
running app, `tokens.css` wins. `tabbed-dialog.css` was the live source of 27 `--jini-*`
values for every settings and tabbed dialog; **18 of the 27 now resolve differently.**

| | was (tabbed-dialog.css) | now |
|---|---|---|
| `--jini-bg-panel` | `#fdfcfa` (warm) | `oklch(100% 0 none)` |
| `--jini-text` | `#1a1916` (warm) | `oklch(24% 0.022 262)` (cool) |
| `--jini-accent` | `#c96442` | `oklch(55.29% 0.1129 43.4)` |
| `--jini-shadow-md` | warm `rgba(28,27,26,…)` | cool `rgba(20,28,45,…)` |
| `--jini-radius-lg` | `12px` | `16px` (+33%) |

Net effect: a warm→cool re-skin of Jini's own dialog chrome, plus Tovu's radius scale
imposed on components authored against a different one. Nobody decided this.

**Confirmed footgun in the contract's default.** `--jini-accent` resolves twice at `:root`:

```
--jini-accent: oklch(55% 0.14 250)        <- tokens.css default — hue 250 is BLUE
--jini-accent: oklch(55.29% 0.1129 43.4)  <- themes/tovu.css, wins here
```

Zana is saved only because it imports a brand theme third. **A consumer importing
`tokens.css` alone re-skins every Jini dialog to neutral blue.** The brand-neutral default
chosen in §3 — on the reasoning that `tabbed-dialog.css` would still win — is the
mechanism of the bug.

Open decision, routed to the fix pass: (a) contract wins and Jini chrome adopts host
branding; (b) contract defers via weaker scoping or an opt-in palette import; (c) the
contract's *neutral defaults* equal `tabbed-dialog.css`'s current values, so bare
`tokens.css` changes nothing and only an explicit theme re-skins. **(c) is preferred** —
it applies the "fail closed" principle (§7.7) to the CSS layer — but it conflicts with
brand-neutrality, since those values are themselves a leaked product brand.

### 7.7 The unifying defect: this design fails OPEN in four places

Not four bugs. One choice, made four times:

| layer | defaults to | should default to |
|---|---|---|
| `parseCssBlocks` | accept what it cannot parse | throw a parse error |
| `validateTheme` | no violation when it cannot see | report what it could not check |
| `flattenTheme` | emit the contract default on selector mismatch | refuse — the override was discarded |
| `tokens.css` | apply dark when the consumer said nothing | require an explicit opt-in |

**Fix the principle, not the four instances.** Every default becomes *refuse and report*
rather than *proceed quietly*.

This is also the honest summary of how the whole exercise went wrong: three of the four
were invisible to value-comparison, and the fourth (§7.6) was a claim written into a
comment as a reassurance and never measured. Two independent agents attacking the work
found all of it; the author found none of it.

### 7.8 `tabbed-dialog.css`'s ungated dark query — measured, and it is NOT a latent bug

**Owner decision required. Nothing was edited: `tabbed-dialog.css` is consumed live by Tovu.**

`packages/ui/src/features/tabbed-dialog/styles/tabbed-dialog.css:70` ships
`@media (prefers-color-scheme: dark) { :root { … } }` with no `[data-theme]` gate, while
`tokens.css:313` now gates its equivalent on `[data-theme='system']`. §7.1 filed this as
"a pre-existing seam the contract surfaced." That framing is wrong in both directions, and
the correction changes what the fix has to be.

**Correction 1 — `settings-dialog.css` ships no media query of its own.** `tokens.css:111-113`
says both files do. Parsed: `settings-dialog.css` contains zero `prefers-color-scheme`
blocks; it inherits the one above through its `@import`. One source, not two.

**Correction 2 — the media query is not a latent hazard in Tovu. It is load-bearing.**
Tovu's Settings panel implements its *"system"* appearance option **with** it:

```
apps/admin/src/features/settings/rules.ts:349   resolveDialogDataTheme:
    return theme === "system" ? undefined : theme;   // system -> NO attribute
apps/admin/src/features/settings/SettingsUi.tsx:845
    <div className="settings-ui-section" data-theme={dialogDataTheme}>
```

`"system"` renders no attribute *on purpose*, so the panel falls through to the media
query. Gating that query on `[data-theme='system']` would make Tovu's shipped "system"
option render **light on a dark OS** — a silent regression of a working control.

**Correction 3 — and the same gate breaks Jini's own theme applier.** `AppearanceTab.tsx:61`
does the identical mapping, and `utils/appearance.ts:39-41` *removes* the attribute:

```
const appliedTheme = theme === 'system' ? undefined : theme;   // AppearanceTab.tsx:61
if (theme === 'light' || theme === 'dark') root.setAttribute('data-theme', theme);
else root.removeAttribute('data-theme');                       // appearance.ts:39-41
```

`AppearanceTheme` is typed `'light' | 'dark'`. **No code path in the Jini stack can emit
`data-theme="system"`, so `tokens.css`'s new `[data-theme='system']` block is currently
dead.** `dist/tokens.css` is byte-identical to `src/`, so this is the shipped state. The
§7.1 fix closed the fail-open hole and opened an unreachable-code one; that is the third
instance of a fix landing on one side of a two-repo contract.

#### What a dark-OS operator actually sees

Measured with real `getComputedStyle` in headless Chromium at `colorScheme: 'dark'`
(harness: `09-evidence/order-repro.mjs`), rendering `.jini-tabbed-dialog` under four
stylesheet arrangements. Not a resolver — §7.2's lesson applied.

| | dialog background | dialog text | dialog border |
|---|---|---|---|
| **A.** Zana today (`tabbed-dialog` → `tokens.css`) | `oklch(0.94 0.008 250)` | `oklch(0.24 0.022 262)` | `oklch(0.915 0.007 255)` |
| **B.** Zana, order flipped | `rgb(42, 40, 37)` | `rgb(232, 228, 220)` | `rgb(51, 49, 40)` |
| **C.** Tovu pre-migration (no `tokens.css`, unpinned) | `rgb(42, 40, 37)` | `rgb(232, 228, 220)` | `rgb(51, 49, 40)` |
| **D.** Tovu pre-migration, `data-theme="light"` pinned | `rgb(255, 254, 252)` | `rgb(26, 25, 22)` | `rgb(225, 229, 235)` |

**B is byte-identical to C.** The "hypothetical" flipped-order state is not hypothetical —
it is exactly what Tovu renders today wherever the pin is absent or escaped. All **18 of 18**
names in the dark block change between A and B, and between C and D.

**All 18 are contested.** Every name `tabbed-dialog.css` sets in its dark block is also
declared at `:root` in `tokens.css` — zero names are uncontested. Both blocks are
specificity `(0,1,0)` (a media query adds none), so in Zana the winner is decided *purely*
by source order, for the whole set or none of it. That is the definition of order luck.

**But the order does not currently flip.** Checked in the real production bundle
(`Zana/apps/admin/dist/assets/index-k1bn5L6H.css`, built 12:11 today): `tabbed-dialog.css`
sits at byte offset ~204, `tokens.css` at ~106,805 — measured, not inferred. The likely
mechanism (inference, not measured) is that Rollup emits CSS in module-evaluation order and
`main.tsx:3` (`./App` → `settings-dialog.css` → `@import tabbed-dialog.css`) is evaluated
before `main.tsx:7` (`./styles.css` → `@import '@jini-ai/tokens/tokens.css'`).

Dev and prod agree today, and the ordering has no split chunk to disturb it: Zana's admin
contains no `React.lazy` and exactly one dynamic `import()` (`lib/agent-screenshot.ts:270`,
`html2canvas-pro`, which carries none of these stylesheets). **The risk is real but currently
unrealized — and it would flip silently the first time a Settings route is lazy-loaded, a
change nobody would connect to dialog colors.** Tovu's admin has the identical `main.tsx`
import order, so the same holds there.


#### Which surfaces are exposed

Both admins pin `data-theme="light"` on seven wrappers. An attribute selector is `(0,1,1)`
and beats the media query's `:root` regardless of load order, so these are safe in every
arrangement — `App.tsx:282` (assistant dock), `PlaceholderTabs.tsx:76`,
`AgentPlugins.tsx:137`, `Authentication.tsx:158`, `Media.tsx:993`, `AiAssistant.tsx:1039`,
`SettingsUi.tsx:845` (when the choice is not `system`).

Exposed regardless of pinning:

1. **The Settings panel on `"system"`** — intentional today, breaks under the gate (above).
2. **Portalled `CustomSelect` menus.** `createPortal(menu, document.body)` escapes every
   wrapper pin. Already mitigated: `CustomSelect.tsx:490` copies `originTheme` from the
   trigger's nearest `[data-theme]` ancestor. Where that ancestor is absent it is `null`
   and the menu follows the OS — correct for `system`, and the exact failure
   `settings-dialog.css:939-943` records measuring (`background rgb(34,33,32)` on
   `color oklch(0.24 0.022 262)`: dark text on a dark menu).

The seven pins are not defensive style — they are a workaround for this query, documented
as such at `Media.tsx:980-986` and `App.tsx:264-272`.

#### Status change observed mid-analysis: Tovu is now migrated in-tree

At **13:15 today**, while this section was being written, another session applied the token
migration to `Tovu/apps/admin/src/styles.css` in the working tree (uncommitted; `HEAD` is
`4a3f499d`). It now `@import`s `tokens.css`, `admin-aliases.css` and `themes/tovu.css`, and
its import order is identical to Zana's — `main.tsx:3` (`./App` → `settings-dialog.css` →
`tabbed-dialog.css`) before `main.tsx:7` (`./styles.css` → `tokens.css`).

Two consequences, neither of them optional to record:

1. **§7.1's BLOCKING objection is answered by the gate, not by avoidance.** Tovu can adopt
   `tokens.css` safely *because* its dark block is gated on `[data-theme='system']`, which
   nothing in Tovu emits — so the admin stays light on a dark OS, which is the documented
   intent. The gate is what made the migration adoptable.
2. **Tovu has thereby inherited the exact contested-cascade state described above.** All 18
   `--jini-*` names are now claimed by both `tokens.css` and `tabbed-dialog.css`'s ungated
   dark block, at equal specificity, in a product whose admin is deliberately light-only.
   Rows B and C of the table are the same pixels; Tovu is now one stylesheet-ordering change
   away from row B across its whole dialog chrome.

This raises the priority of the fix below from "consistency cleanup" to "the last unfenced
edge in a migration that has now shipped to both products". It does not change the fix.

#### Recommended fix — one change, two repos, in this order

The gate cannot land alone. `tabbed-dialog.css` and `resolveDialogDataTheme` are two halves
of one contract, and today `undefined` is the wire format for "system".

1. **Jini** — `utils/appearance.ts`: widen `AppearanceTheme` to `'light' | 'dark' | 'system'`
   and stamp `data-theme="system"` instead of removing the attribute; drop the
   `system → undefined` mapping at `AppearanceTab.tsx:61`. This alone makes
   `tokens.css:314`'s block reachable and is independently correct.
2. **Jini** — `tabbed-dialog.css:70`: gate on `[data-theme='system']`, matching
   `tokens.css:313-315` exactly.
3. **Tovu / Zana** — `resolveDialogDataTheme`: return `"system"` rather than `undefined`.

Steps 1–2 land together or Tovu's Settings "system" option regresses; step 3 is what makes
it work again and is a one-line change in each admin. After this the seven `data-theme="light"`
pins become redundant but stay harmless — do not remove them in the same change.

**Alternative if two-repo coordination is not acceptable:** leave `tabbed-dialog.css` alone
and instead **un-gate `tokens.css`** back to a bare media query. Rejected here: it reinstates
the §7.1 regression for any host that never opted into OS dark. Recorded so the decision is
visible rather than implied.

**Do not** "fix" this by pinning `data-theme="light"` on `<html>`. That kills the working
appearance control rather than the seam, which is what `SettingsUi.tsx:450-454`'s
`livePreview={false}` comment already declined to do for the same reason.

### 7.9 The `--fg-*` scale — settled, and the fifth answer was also wrong

§7.5 catalogued four wrong answers to this. The premise carried into the fix pass —
*"`@jini-ai/tokens` declares only `--fg-2`"* — is the fifth. Re-derived from source with a
brace-matching CSS parser over an explicit `find`-built file list excluding `dist*`,
`node_modules`, `.vite` and `coverage`; comments stripped before matching, so no
grep-flag, `\s`, or line-anchor trap applies. Method: `09-evidence/fg.py`.

**`@jini-ai/tokens` declares all three**, not one — in the alias layer, not `tokens.css`:

```
packages/tokens/src/aliases/admin.css:49   --fg-1: var(--jini-text-strong);
packages/tokens/src/aliases/admin.css:51   --fg-2: var(--jini-text-secondary);
packages/tokens/src/aliases/admin.css:52   --fg-3: var(--jini-text-muted);
```

Anyone who checked `tokens.css` alone found `--fg-2` and stopped. The alias file is a
separate entry point (`@jini-ai/tokens/admin-aliases.css`) and is where the whole
unprefixed vocabulary lives. That is the mechanism behind answer five.

**`Tovu/apps/admin/src/` (read-only), all extensions, `dist*` excluded.** This file moved
*while this section was being written* — both states are recorded, because which one is
true depends on whether you read the commit or the working tree.

| name | decls @ commit `6ee9452a` (13:02) | decls in working tree (13:16) | references | refs **without** a `var()` fallback |
|---|---|---|---|---|
| `--fg-1` | **1** — `styles.css:36` | **0** | 8 | **8** (all of them) |
| `--fg-2` | **2** — `styles.css:37` (light), `:164` (dark) | **0** | 82 | 82 |
| `--fg-3` | **0** | **0** | 2 | **0** — both are `var(--fg-3, var(--fg-2))` |

The eight bare `--fg-1` sites, at the 13:02 line numbers: `styles.css:631, 668, 747, 773,
790, 813, 3343` and `styles/playground.css:72`. The two `--fg-3` sites: `styles.css:618, 811`.

**`tovu-07`'s fix landed and has since been superseded, not reverted.** `6ee9452a`
*"fix(admin/styles): declare --fg-1 as an alias of --fg"* is in history and in `HEAD`, where
`styles.css:36` reads `--fg-1: var(--fg);` — confirmed. Committed at **13:02 today**;
§7's brief said ~12:58, the commit timestamp is 13:02.

At **13:15 today another session applied the Tovu token migration in the working tree**
(uncommitted, not this agent's work — nothing under `Tovu/` was modified here).
`Tovu/apps/admin/src/styles.css:32-34` now reads:

```
@import '@jini-ai/tokens/tokens.css';
@import '@jini-ai/tokens/admin-aliases.css';
@import '@jini-ai/tokens/themes/tovu.css';
```

and every local `--fg*` declaration is gone — all three names now come from
`admin-aliases.css`. So `--fg-1` is still closed, by the alias layer rather than by the
one-line commit. **The commit is now redundant in the working tree but must not be reverted:**
it is the only thing closing those eight references if the migration is rolled back.

The `var(--fg)` form `6ee9452a` chose was the right one regardless — it re-resolves against
whichever `--fg` is cascaded, so it tracks both themes with no dark-block twin, which is why
`--fg-1` needed one declaration where `--fg-2` needed two. `admin-aliases.css` uses the same
technique (`--fg-1: var(--jini-text-strong)`), which is why it also needs no dark block.

**Final state of the question:** `--fg-1` was a real bug (8 undeclared bare references) and
is now closed in Tovu. `--fg-3` was never a bug — both references degrade cleanly through
their fallback. §7.5's corrected reading holds; only the count of declarations in
`@jini-ai/tokens` was wrong.

**One consequence worth flagging, not a defect.** Zana declares **zero** of the three
locally and takes all three from `admin-aliases.css`. That silently *changes* its two
`var(--fg-3, var(--fg-2))` sites (`Zana/apps/admin/src/styles.css:482, 675`): with `--fg-3`
now declared they resolve to `--jini-text-muted` (`oklch(53% 0.016 258)`) instead of taking
the `--fg-2` fallback (`oklch(34% 0.02 262)`) — a legitimately lighter label, but a visible
change nobody listed. Checked and clear: all four `tokens.css` theme blocks declare the
same 40 names, so no alias goes undefined in dark mode.
