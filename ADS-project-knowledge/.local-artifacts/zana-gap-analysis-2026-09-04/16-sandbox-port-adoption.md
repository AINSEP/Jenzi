# Stage 5a — adopting `SandboxProviderPort` with a local child-process driver

Software Architect (dispatched subagent), 2026-09-05. Persona loaded from
`AI-Dev-Shop/agents/software-architect/skills.md`; evidence rules from
`framework/governance/anti-hallucination-policy.md`.

**Scope.** Verify `12-server-reuse-plan.md` §0 finding 2 / §7.3 against
`Jini/packages/sandbox/` source, then implement the port in Zana. Every claim about Jini carries a
`file:line`. Jini was read, never modified. Zana writes are confined to
`apps/server/src/sandbox/**` and this file.

---

## 1. The finding, checked line by line

The plan's finding 2 holds. It is one of the better-supported claims in that document, and the two
places it is imprecise both make the recommendation *more* work, not less.

| Plan's claim | Verdict | Evidence |
|---|---|---|
| `@jini-ai/sandbox` exists; description is "boot an environment, mount files, install deps, run commands, preview, and tear down — behind one interface with a driver-neutral core" | **True, verbatim** | `packages/sandbox/package.json` `description` — quoted exactly |
| 1,126 LOC | **True, exactly** | non-test `src/`: core 328 (`ports.ts` 237 + `errors.ts` 59 + `index.ts` 32) + e2b 798 = 1,126 |
| `./core` is a 237-line port: boot, `mountFiles`, `installDependencies`, `startProcess`, `getPreview`, `onFileChange`, `teardown` | **True** | all nine verbs at `core/ports.ts:145-216`; `ports.ts` is 237 lines (the *file*; the `SandboxProviderPort` interface itself is 3) |
| `SandboxProviderPort` is the seam; `BootOptions = { template?: string }` | **True** | `core/ports.ts:235-237`, `223-226` |
| E2B Firecracker microVM driver | **Exists and is complete in code — but has never been run.** See §1.1 | `e2b/provider.ts:73-89`; 798 non-test LOC, 1,132 test LOC across 8 files |
| `default-vite-react-template.ts` is real | **True, and unusable as an import.** See §1.2 | `e2b/default-vite-react-template.ts:137-146` |
| Nothing imports it | **True** | zero `import` sites in Jini, Zana or Tovu. Three prose mentions only: `packages/vibecoding/README.md:50`, `vibecoding/src/react/components/DocumentPreview.tsx:39,44` |
| No `.` export — import `@jini-ai/sandbox/core` | **True, and enforced** | `package.json` `exports` has only `./core` and `./e2b`; rationale at `core/index.ts:8-11` |

**The strongest single piece of evidence the plan did not cite.** `core/ports.ts:26-38` names three
intended adapters, and the second is:

> `local` (desktop: spawn `npm`/`vite` on the user's own machine, not yet built) — a
> `PreviewTarget.url` is `http://localhost:<port>`, `boot()` can resolve near-instantly, and the
> project root is the user's real, possibly-non-empty directory.

The port was designed with exactly this driver in mind and says so before any of it was written.
That converts "will the seam hold for a local driver?" from a bet into a check — and the check
passed: implementing it required no change to, and no strain against, any part of the interface.

### 1.1 The E2B driver has never touched a real sandbox

`README.md:193-197` and `wrap-e2b-sandbox.ts:128-138` both disclose it: no E2B credentials were
available while building the adapter, `listFiles`'s assumption that `EntryInfo.path` is absolute is
flagged as inferred-not-confirmed, and `provider.ts:1-9` records that the one file importing the
SDK "carries no dedicated unit test of its own."

This does not weaken the Stage 5a recommendation — it sharpens what the swap buys. "Swap in
Firecracker later without touching a caller" is true of the *call sites*. It is not "swap in a
proven backend": the E2B driver is well-written and heavily unit-tested against a fake, and
unexecuted. Budget an integration pass against real E2B when hosted execution arrives. That is a
day, not a rewrite — but it is not zero, and the plan reads as though it were.

### 1.2 Two traps in the template the plan missed

The plan says "`./e2b` is the reference implementation and `default-vite-react-template.ts` the
reference template." Both are references to *read*. The template cannot be imported:

1. **It is exported from `./e2b`, not `./core`** (`e2b/index.ts:11`). That barrel also exports
   `createE2bSandboxProvider` from `provider.ts`, whose line 16 is
   `import { Sandbox } from '@e2b/code-interpreter'`. Node executes whatever the static import graph
   reaches — the exact reason `core/index.ts:8-11` gives for the package having no `.` export — so
   importing the template would pull the E2B SDK into a driver that has nothing to do with E2B, and
   make an optional peer dependency mandatory to run a local child process.
2. **Its `vite.config.js` sets `hmr: false`** (`default-vite-react-template.ts:53`). Stage 5a's
   acceptance criterion is *"saving again hot-reloads it."* Copied verbatim, the template fails the
   test it was cited to satisfy.

Also `"dev": "vite --host"` (line 26) binds `0.0.0.0` — correct behind a microVM's forwarder,
wrong on a developer's laptop, where it publishes model-authored code to the local network.

Zana therefore carries `local-template.ts`, identical to Jini's except those three lines, each
change annotated at its constant. `__tests__/local-template.test.ts` reads Jini's real source and
asserts both the claims above and byte-parity for the six files that were meant to stay identical —
so if Jini's template changes, the suite says so instead of the comment going quietly stale.

---

## 2. What was built

`apps/server/src/sandbox/` — 1,030 LOC, 526 LOC of tests, **61 tests passing**.

| File | LOC | Job |
|---|---|---|
| `index.ts` | 33 | Barrel + the one-line mount |
| `local-provider.ts` | 162 | `createLocalSandboxProvider` → `SandboxProviderPort`. Port allocation, env allowlist, per-app project roots |
| `local-session.ts` | 320 | The nine `SandboxSession` verbs against a directory |
| `child-process.ts` | 190 | Spawn, observe, and reliably stop a process *group* |
| `local-template.ts` | 187 | Vite/React starter, loopback + HMR |
| `project-root.ts` | 70 | Path containment, exclusions, path conventions |
| `errors.ts` | 68 | Node `errno` → `SandboxErrorCategory` |

### The one-line mount

```ts
const sandboxes = createLocalSandboxProvider({ rootDir: path.join(dataDir, 'sandboxes') });
```

with `import { createLocalSandboxProvider } from './sandbox/index.ts';`. `sandboxes` is a
`SandboxProviderPort`. `main.ts:28-34` already anticipates it — its `workspaceDir` comment says
"Stage 5 replaces this with a per-app sandbox behind `SandboxProviderPort`; until then one shared
workspace is the honest placeholder."

No HTTP surface is included. Stage 5a is "implement the port with a local driver"; routes belong at
`composeJiniKernel`'s `onAfterApiRoutes` seam, and putting them in the driver would couple it to a
transport it must not know about.

### Verified end to end, not just unit-tested

Run for real against the built module (`npm install` over the network, a real Vite dev server):

```
mounted 8 files → npm install exit 0 → PREVIEW http://127.0.0.1:49661
index.html served: true
agent edits src/App.jsx → vite serves the edited module: true
self-write suppression: mountFiles produced 0 events (want 0)
port freed after kill: true
```

**Precisely what that does and does not prove.** It proves the full Stage 5a chain — mount, install,
start, preview, edit, re-serve, terminate, free the port. It does **not** prove browser HMR: the
edited module is served on request, which is module-graph invalidation; whether a connected browser
receives a hot update over the HMR websocket was not tested headlessly. HMR is enabled (Jini's
disabling of it is removed) but the browser half is unverified.

### Four deliberate departures from the E2B adapter

Each is forced by "local", not preference, and each is documented at its site.

1. **No shell, anywhere.** E2B's API takes one command *string*, so `wrap-e2b-sandbox` builds one
   and `shell-quote.ts` exists to stop LLM-authored arguments being reinterpreted. `spawn` takes an
   argv array — no shell parses these arguments, so there is nothing to quote and nothing to get
   wrong. This is the one place the local driver is structurally *safer*.
2. **Process-group termination with SIGTERM→SIGKILL escalation.** `npm run dev` spawns `vite`;
   `vite` holds the port. Killing the direct child reaps `npm` and leaves `vite` running and
   unreachable. `detached: true` plus signalling `-pid` reaps the tree, and `stop()` resolves only
   once the process is actually gone, which is what `ProcessHandle.kill`'s "Resolves once it has
   actually stopped" (`core/ports.ts:125`) requires and a bare `child.kill()` does not. Verified:
   "port freed after kill: true". POSIX only — Windows is not claimed.
3. **Every spawned process is tracked for teardown, not only `startProcess` ones.** E2B can track
   only background processes because `handle.kill()` destroys the VM and takes an in-flight
   `npm install` with it. Nothing here does. `core/ports.ts:205-215` states a floor, not a ceiling.
4. **`onFileChange` suppresses the caller's own `mountFiles` writes** (250 ms window) and
   disambiguates `rename` into created/deleted with one `existsSync`, where E2B must conservatively
   report `modified` because its event carries no old/new pair (`wrap-e2b-sandbox.ts:106-113`). The
   suppression is a time-window heuristic and is labelled as one in the source.

### It is not a security boundary, and the code says so

`local-provider.ts`'s header carries the list in full, as a checklist a hosted deployment must be
audited against rather than a disclaimer: same uid (so `~/.ssh`, the Zana checkout, and the daemon's
own event log are readable and writable), same network namespace (including `127.0.0.1:5473`, the
daemon itself — its origin guard is not an authentication boundary against a same-host process), no
CPU/memory/disk/process caps, `npm install` executing arbitrary registry lifecycle scripts, and
string-level path containment that a symlink inside the project root defeats.

One mitigation is taken because it is nearly free: sandboxed processes get an **environment
allowlist** (`PATH`, `HOME`, `SHELL`, `USER`, `LOGNAME`, `LANG`, `LC_ALL`, `TMPDIR`, plus `PORT`),
not `process.env`. The server's environment holds Zana's model API keys, and there is no reason to
hand them to model-authored code. Tested: a variable set on the server reads as `undefined` inside
the sandbox. This narrows one hole and closes none of the others, which is the point — isolation is
a property of the *driver*, and the driver is the replaceable part.

---

## 3. The driver swap path

**Verified mechanically.** `createE2bSandboxProvider(config?: E2bProviderConfig):
SandboxProviderPort` (`e2b/provider.ts:73`) and `createLocalSandboxProvider(config:
LocalSandboxProviderConfig): LocalSandboxProvider` have the same shape, and
`LocalSandboxProvider extends SandboxProviderPort`. Any code holding a `SandboxProviderPort` accepts
either. The swap is one construction site:

```ts
- const sandboxes = createLocalSandboxProvider({ rootDir: path.join(dataDir, 'sandboxes') });
+ const sandboxes = createE2bSandboxProvider({ apiKey: process.env.E2B_API_KEY });
```

### What stays cheap

- **Every call site.** `mountFiles` / `readFile` / `listFiles` / `runCommand` /
  `installDependencies` / `startProcess` / `getPreview` / `onFileChange` / `teardown` are identical.
  The plan's central claim survives contact with an actual second implementation.
- **The fleet manager above the port.** Stage 5b's app registry, eviction, and concurrency budget
  are written against `SandboxProviderPort` and are driver-agnostic by construction.
- **Error handling.** Both drivers reject with `SandboxOperationError` carrying the same six
  categories. A caller branching on `category` never learns which backend it has.

### What does not stay cheap — four items, none of them fatal, all cheaper to know now

1. **`PreviewTarget.url` changes shape.** Local returns `http://127.0.0.1:<port>`; E2B returns
   `https://<forwarded-host>`. The port refuses to encode a preference between them on purpose
   (`core/ports.ts:75-83`), which makes this a *caller discipline* problem rather than a port gap:
   anything that hardcodes loopback, assumes same-origin, or builds an iframe CSP from a fixed
   origin breaks on the swap. **Rule to adopt now, while there is one caller instead of ten: treat
   `PreviewTarget.url` as opaque.**
2. **The template swaps too.** Zana's is loopback + HMR; E2B's needs `allowedHosts` for
   `.e2b.app`/`.e2b.dev` and `--host`. "Not touching a single caller" is true of the port and false
   of the template — a second, much smaller thing that also changes. Keeping both templates in the
   same shape (same eight files, same dependency set, diff confined to `vite.config.js` and one
   script line) is what keeps that a config swap rather than a port.
3. **`BootOptions.template` means different things.** For E2B it names a VM image; the local driver
   has no images and ignores it (documented at `local-provider.ts`'s `createLocalSandboxProvider`).
   A caller that sets it for E2B gets a silent no-op locally. Naming it here so it is a known
   asymmetry rather than a debugging session.
4. **The E2B driver is unproven at runtime** (§1.1). Budget an integration pass.

### What the port does not close, confirming §7.3

`SandboxProviderPort` is `boot(options?): Promise<SandboxSession>` and nothing else. No id, no
registry, no lookup, no pool, no eviction, no concurrency budget, no persistence of app↔sandbox
across a restart. The plan says this and it is exactly right. Two small pieces of Stage 5b are
nonetheless already here, because they were unavoidable rather than speculative:

- **Port allocation with a shared reservation set.** `allocatePort` from `@jini-ai/sidecar` probes
  by binding port 0 and closing it, so two concurrent boots can be handed the same port; its
  `reserved` set defaults to a fresh `Set` per call (`sidecar/src/port.ts:105-111`), which defeats
  the protection. The provider holds one set across every boot. Two apps previewing at once is
  Stage 5b's whole point, so this had to be right before 5b exists. Tested.
- **`projectName`.** Supplying it makes `boot()` reuse one project root across restarts — the
  smallest useful fragment of an app registry, without pretending to be one. Tested: files written
  before teardown are readable after a fresh boot.

Everything else in bucket (d) is untouched and remains the real work.

---

## 4. A decision the plan did not surface

`README.md:27-33` lists `./local` as **"not built — confirmed shipping target"** for Jini itself, on
the stated grounds that a host shipping as both web and desktop needs both. Zana has now built a
local driver that Jini intends to build.

Three options, in order of preference:

1. **Keep it in Zana, offer it upstream.** It is 1,030 LOC with 61 tests against the published port.
   If Jini takes it, Zana deletes its copy and imports `@jini-ai/sandbox/local` — the same swap
   described above, in the cheap direction. Recommended: Zana ships now and is not blocked.
2. **Wait for Jini's.** Blocks Stage 5a on another repo's schedule for a component the plan
   correctly identifies as Zana's core product mechanism. Not recommended.
3. **Both ship independently.** The bad outcome — two local drivers, divergent, one of them dead.
   Worth an explicit decision rather than arriving at it by default.

This belongs to whoever owns the Jini relationship, not to this stage. Flagging it, not deciding it.

---

## 5. Wiring the coordinator must do (files this agent does not own)

`apps/server/src/sandbox/**` is self-contained and typechecks clean. Four one-line changes elsewhere:

1. **`apps/server/src/main.ts`** — the mount, after `workspaceDir`:
   ```ts
   import { createLocalSandboxProvider } from './sandbox/index.ts';
   const sandboxes = createLocalSandboxProvider({ rootDir: path.join(dataDir, 'sandboxes') });
   ```
2. **`apps/server/package.json`** — `"@jini-ai/sandbox": "^0.3.0"` in `dependencies`; `"vitest"` in
   `devDependencies` if the tests are to run from this package.
3. **`apps/server/setup-links.sh:19`** — add `sandbox` to the package list:
   `for pkg in server core daemon agent-runtime http-kit sqlite sidecar protocol sandbox; do`
4. **Move the four test files to `apps/server/tests/sandbox/`.** Root `vitest.config.ts`'s
   `include` is `apps/**/tests/**/*.test.ts`, which does not match
   `apps/server/src/sandbox/__tests__/` — so as placed, `pnpm test` runs none of these 61 tests.
   They were put under `src/` to match the package being ported
   (`Jini/packages/sandbox/src/core/__tests__/`) and to stay inside this agent's file ownership,
   but Zana's convention is settled the other way: `vitest.config.ts`'s own comment says "never
   inside src/", and a parallel agent has since landed `apps/admin/tests/`. Moving them needs no
   config change and is the consistent choice; widening the glob to
   `"apps/**/src/**/__tests__/*.test.ts"` would work but pushes against the stated convention.
   Note Zana still has no root `node_modules`, so the suite cannot currently be run from the root
   at all — it was run here with Jini's vitest binary against an isolated config.

**Ephemeral state created during this work, so it does not drift silently:** `@jini-ai/sandbox` and
`vitest` were symlinked into `apps/server/node_modules/` to typecheck and run the suite.
`node_modules/` is gitignored; items 2 and 3 above are the reproducible form. Without them a fresh
clone will not resolve `@jini-ai/sandbox/core`.

---

## 6. Does the Stage 5a recommendation still hold?

**Yes, and more strongly than the plan argued it.** The plan reasoned from the package description
and the shape of the interface. Two things now support it that could not before:

- The port's own author wrote `local` into the design before building `e2b`
  (`core/ports.ts:26-38`), including the asymmetry that would have broken a naive port — that a
  local project root "may already contain files this package never mounted", which is why
  `mountFiles` is upsert-only on every adapter (`core/ports.ts:146-155`). A port that had assumed a
  fresh remote VM would have needed a breaking change here. It does not.
- A second implementation now exists and required no concession from the interface. That is the
  only real test of a seam, and it passed.

**Two corrections to how the plan states it.** "The isolation upgrade then costs one adapter" — the
adapter exists but has never been run (§1.1), so it costs one adapter *plus an integration pass*.
And "the reference template" cannot be imported and would fail 5a's own acceptance criterion if
copied verbatim (§1.2). Neither changes the decision; both change the estimate.

**On the deadline framing** — "the expensive thing is cheap right now and expensive later" — this is
right, but the mechanism deserves restating, because the cheap part is not the one it sounds like.
Writing the local driver was not expensive and would not have been expensive later either. What
would have become expensive is the discipline: every caller reaching a preview process directly,
every place assuming a loopback URL, every hardcoded port. Taking the port now costs one indirection
and buys the constraint that those call sites cannot be written. §3's item 1 — treat
`PreviewTarget.url` as opaque — is that same discipline for the one thing the port deliberately
does not enforce, and it is worth writing down while Zana has one caller instead of ten.

---

## 7. Handoff contract

**Inputs used.** `Jini/packages/sandbox/` (`package.json`, `README.md`, all of `src/core/` and
`src/e2b/`, `src/core/__tests__/loads-without-driver.test.ts`, `dist/core/index.js`);
`Jini/packages/sidecar/src/{port.ts,types.ts,index.ts}`; `Zana/apps/server/{package.json,
tsconfig.json,setup-links.sh,src/main.ts}`; `Zana/{package.json,tsconfig.base.json,vitest.config.ts,
pnpm-workspace.yaml,.gitignore}`; `12-server-reuse-plan.md` §0, §6, §7.3.

**Output.** `apps/server/src/sandbox/**` — 1,030 LOC + 526 test LOC, 61 tests passing, `tsc --noEmit`
clean, Stage 5a acceptance verified end to end against a real Vite dev server.

**Risks.** (1) The E2B driver is unexecuted; the swap is cheap but not free. (2) `PreviewTarget.url`
shape differs between drivers and nothing enforces opacity at the type level — a caller *can* hardcode
loopback. (3) Jini intends to ship its own `./local` adapter (§4). (4) `fs.watch` recursive latency is
platform-dependent; the self-write suppression window is a heuristic. (5) Process-group termination is
POSIX-only.

**Not verified.** Browser-side HMR over the websocket (module re-serving was verified).
`installDependencies` against the real npm registry inside the unit suite — exercised only in the
manual end-to-end run above. Windows behaviour of any kind.

**Suggested next assignee.** Programmer, for the four wiring lines in §5. Software Architect returns
for Stage 5b — the app registry is bucket (d), needs its own ADR, and `daemon-supervisor.ts`
generalized to a keyed pool is its starting point, not this port.
