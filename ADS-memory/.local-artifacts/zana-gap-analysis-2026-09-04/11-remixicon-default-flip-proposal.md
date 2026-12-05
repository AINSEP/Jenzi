# RemixIcon self-injection — proposal to flip the default OFF

**Status: PROPOSAL. Not implemented. Needs Leona's decision.**
**Recommendation: DON'T FLIP.**

Written 2026-09-05. Nothing under `Tovu/` was modified. Nothing was built or committed.

---

## The bug being discussed

`Jini/packages/ui/src/react/components/RemixIcon.tsx:40` resolves its stylesheet with
`new URL('./remixicon-font/remixicon.css', import.meta.url)`. That survives **only**
untouched, unbundled ESM — which describes none of its real consumers.

Its doc comment at lines 26-29 asserted the opposite: *"Vite/Rollup/webpack all rewrite
this correctly at build time."* They do not. **Four** separate hosts independently
discovered this and each privately invented the same `data-jini-remixicon` workaround,
none of them reporting it upstream — each apparently assuming the comment was right and
their own setup was wrong.

## The proposed change

Delete the `useEffect` call to `ensureRemixIconStylesheet()`, so the package never loads
its own stylesheet and every host supplies one.

## Per-consumer impact — all four known consumers break NOTHING

| Consumer | Bundler | Failure it hit today | Effect of the flip |
|---|---|---|---|
| Tovu admin (`apps/admin/src/main.tsx:6,27-30`) | Vite ESM | CSS copied as opaque asset; nested `url(./remixicon.woff2)` never resolved → font absent from build | **No break, zero edits** — already imports `?inline` and injects with the marker |
| Tovu site-chat (`apps/site-chat/src/remixicon-override.ts`) | Rollup iife | Degraded to `data:text/css`; relative `@font-face` has no base → fetch never attempted (`document.fonts` = `error`) | **No break, zero edits** — serves the CSS + woff2 as static files |
| Zana Studio (`apps/studio/src/main.tsx:3,29-32`) | Vite dev pre-bundle | Module flattened into `.vite/deps/`; URL resolves against the chunk → 404 | **No break, zero edits** |
| Zana admin (`apps/admin/src/main.tsx:6,27-30`) | Vite ESM | Same as Tovu admin | **No break, zero edits** |

All four install the marker at module top level *before* `createRoot(...).render(...)`.
Self-injection runs from a `useEffect`, so it only ever had to beat React's commit phase
— which is why all four are already immune to the default's removal.

## Who DOES break — the reason not to do it casually

**Everyone not in that table.** Any host mounting `RemixIcon` in unbundled ESM — where
self-injection genuinely works today — goes from working icons to tofu **silently**:

- no console error
- no failing test (jsdom never loads fonts)
- no build failure

Nothing in CI catches it. The first signal is a human noticing blank squares.

It also breaks hosts through components they never wrote: `@jini-ai/chat`'s `Composer`,
`ChatPane`, `AgentRuntimePicker`; `@jini-ai/ui`'s own `AppChromeHeader`,
`ViewportSwitcher`, `SegmentedToggle`, `BrowserViewportControls`, `CommentSidePanel`. A
host that never types `RemixIcon` still loses its icons.

Semver-major on `@jini-ai/ui` (currently 0.3.4).

## Recommendation: don't flip

**The population it would break is exactly the population the default currently serves
correctly — and it breaks them without a signal.** The additive hardening already in the
tree captures most of the value without taking anything from anyone.

## If the owner approves anyway — sequencing

1. Ship the additive work first (`installRemixIconStylesheet()` + exported marker), so a
   supported opt-in exists *before* anything is taken away.
2. One release where self-injection still fires but warns in dev, naming the explicit import.
3. Flip. By then the four known hosts need no edits at all.

## What WAS done instead (additive, in-tree, unbuilt)

`RemixIcon` and `RemixIconProps` byte-identical, verified by diff:

- `REMIXICON_STYLESHEET_MARKER` **exported** — the magic string stops being copy-pasted
  into four entry files.
- `installRemixIconStylesheet({ href })` — supported opt-in replacing ~8 hand-rolled lines
  per host, pointed at the existing `@jini-ai/ui/remixicon.css` subpath export. Idempotent,
  yields to an existing marker, no-ops without a DOM.
- **Refuses** a `data:`/`blob:` resolved href instead of injecting it. That case is provably
  broken, *and* injecting it would claim the marker — silently suppressing whatever override
  the host installs later. Fails closed, warns once.
- An `error` listener drops the dead `<link>` on the 404 path so the marker isn't held
  hostage, allowing host recovery.
- Doc comment rewritten to lead with the negative, and to quote and retract the false claim
  by name: *"They do not, and that sentence cost four separate hosts an independent
  investigation."*

10 tests in `packages/ui/src/react/__tests__/components/RemixIcon.stylesheet.test.tsx`.

## Live impact right now: ZERO

`packages/ui/dist` and `packages/admin/dist` are untouched (`git status` returns zero
entries for both). Tovu and Zana load built output through their symlinks, so **none of
this reaches either product until someone deliberately rebuilds.** No `pnpm -r build`, no
single-package emit, no install, nothing committed. Every typecheck was `--noEmit`.
