# Stage 5a — adopting `SandboxProviderPort` with a local child-process driver

Software Architect (dispatched subagent), 2026-09-05. Persona loaded from
`AI-Dev-Shop/agents/software-architect/skills.md`; evidence rules from
`framework/governance/anti-hallucination-policy.md`.

**Scope.** Verify `12-server-reuse-plan.md` §0 finding 2 / §7.3 against
`Jini/packages/sandbox/` source, then implement the port in Zana. Every claim about Jini carries a
`file:line`. Jini was read, never modified. Zana writes are confined to
`apps/server/src/sandbox/**` and this file.

**Read §1-§3 first.** They answer the three questions this document is most likely to be opened
for — how the generated site is actually served and what survives a restart (§1), whether Studio can
target Vue and Angular as well as React (§2), and the origin/authentication constraint that governs
whether previews can be shipped safely at all (§3). §4 onward is the port verification and the
implementation.

---

## 1. Serving the live site: what the preview mechanism actually is

The primary question. Answers first, mechanism after; every line below is traced to source, and the
restart answer is the one that should change the schedule.

**Does the port expose a URL?** Yes, and only a URL. `getPreview(): Promise<PreviewTarget>` where
`PreviewTarget` is `{ readonly url: string }` and nothing else (`core/ports.ts:85-87`, `198-200`).

**Is it a port forward, a proxy hop, or a static build?** It depends entirely on the driver — and
**neither driver proxies through the daemon.**

| | E2B driver (Jini's, existing) | Local driver (Zana's, new) |
|---|---|---|
| Mechanism | **Port forward out of the microVM.** `getPreview` returns `` `https://${handle.getHost(previewPort)}` `` (`wrap-e2b-sandbox.ts:286`). `getHost` is E2B's own forwarder: *"Get the host address for the specified sandbox port. You can then use this address to connect to the sandbox port from outside the sandbox via HTTP or WebSocket"* (`e2b@2.39.0/dist/index.d.ts:9905-9922`) | **No forwarding at all.** The dev server binds a loopback port directly and *is* the origin |
| URL shape | `https://<e2b-forwarded-host>` — public internet, HTTPS, E2B-owned DNS | `http://127.0.0.1:<ephemeral port>` |
| Which port | 5173 by default (`e2b/provider.ts:23`) | allocated per boot via `allocatePort` (`@jini-ai/sidecar`) — e.g. `49661` |
| Who owns the URL | E2B's infrastructure | the sandbox's own child process |
| Daemon involvement | **none** | **none** |
| Liveness check | one HEAD with timeout, reject `'timeout'` (`wrap-e2b-sandbox.ts:285-297`) | same, deliberately |

**There is no proxy hop and no static-serving path anywhere in Jini.** Verified: `getPreview`,
`previewUrl`, `proxyPreview` and `/preview` return **zero hits** across all of
`@jini-ai/http-kit/src` and `@jini-ai/server/src`. The preview URL is produced inside the sandbox
adapter and never touches the daemon's HTTP surface — nothing registers, rewrites or relays it.

**What the preview is: a dev server, not a served site.** Both drivers point at whatever the host
started with `startProcess` — in practice `npm run dev`, i.e. Vite in dev mode. Serving a *built*
site works through the same verbs (`runCommand('npm', ['run','build'])`, then `startProcess` a
static server) but neither driver does it and no verb assumes it. A public production URL is a
different mechanism entirely — `@jini-ai/devops/deploy`, the plan's Stage 6.

**How Studio shows it:** `<iframe src={preview.url}>`. Vite's dev server sets no `X-Frame-Options`,
so `localhost:5273` framing `127.0.0.1:<port>` loads. That iframe is the whole integration, which is
why §3 exists.

### What happens on restart — the honest gap

**Nothing persists.** `SandboxProviderPort` is `boot(options?): Promise<SandboxSession>` and nothing
else (`core/ports.ts:235-237`): no id, no lookup, no registry, no reconnect. On a daemon restart:

- every `SandboxSession` is lost — they are in-process objects, not durable records;
- the local driver allocates a **new** ephemeral port on the next boot, so **every preview URL
  previously handed out is dead and unrecoverable**;
- child processes are killed by `teardown` on a graceful shutdown and orphaned on a hard one.

The generated app's **files** survive — they are on disk under `rootDir`, and `projectName` re-opens
the same directory across boots (tested). The **running app** does not.

That is the concrete shape of the plan's bucket (d), and it is the strongest argument for its own
claim that 5a is a demo and 5b is the product: after 5a, "the site is up at a URL" survives exactly
until the next server restart. Restoring it is the app registry — app ↔ sandbox ↔ port ↔ lifecycle,
durable — and no part of it can be sourced from Jini or Tovu.

---

## 2. Can Studio make Vue and Angular?

**Yes. The port is genuinely framework-neutral, and React lives only in a swappable data constant.**
That is checkable rather than a judgement call, and I checked it.

- **Zero framework coupling in the port.** `grep -niE "react|vue|angular|vite|svelte|next|jsx|tailwind|webpack"` across `sandbox/src/core/` returns hits only inside doc-comment *prose* (`ports.ts:29` naming `npm`/`vite` as an example of what a local adapter would spawn; `ports.ts:134,184` citing `npm install` as an example of a streaming command). **No type, no verb, no constant names a framework.**
- **The verbs are generic by construction** — boot, mount files, read, list, run a command, install deps, start a process, get a preview, watch, tear down. That is precisely "boot env, mount files, install deps, run commands."
- **It was a deliberate decision, recorded when it was made.** `sandbox/README.md:139-144`: open-lovable's abstract `SandboxProvider` *"bakes `setupViteApp()`/`restartViteServer()` directly into the interface, assuming every project is a Vite app. `./core` knows nothing about Vite, React, or any framework. Scaffolding a starter template is the host's job."*
- **The template is data, not code.** `DEFAULT_VITE_REACT_TEMPLATE: readonly SandboxFile[]` (`default-vite-react-template.ts:137`) is an array of `{path, content}`; its header calls it *"a convenience export, not part of the adapter's required surface"* (lines 12-17).

**What a second framework costs:** one `readonly SandboxFile[]` constant plus the right dev command.
No driver change, no port change, no session change. Vue is `create-vue`'s output; Angular is
`ng new`'s.

### The one contract a template must honour — not obvious, and now verified

The neutral `startProcess(command, args)` gives the caller no way to *learn* which port to bind; the
port has no `previewPort` accessor by design. Zana's driver closes that by exporting the allocated
port as `PORT` into every spawned process. So **every framework template needs a `dev` script that
binds `$PORT`**:

- **Vite (React, Vue, Svelte):** `port: Number(process.env.PORT) || 5173` in `vite.config.js` — done in `local-template.ts`.
- **Angular:** `ng serve` ignores `PORT`, so the script becomes `"dev": "ng serve --port $PORT"`.

The Angular form depends on a non-obvious detail — `npm run` executes scripts through a shell, so
`$PORT` expands from the injected environment even though the driver spawns `npm` with **no** shell
of its own. Tested rather than assumed:

```
allocated port : 50123
script saw     : 50123
shell-expanded $PORT reaches an npm script: true
```

**Two honest caveats.**

1. **`installDependencies` hardcodes `npm` in both drivers** (`wrap-e2b-sandbox.ts:234-237`, and
   Zana's likewise) while the port's own doc says "the sandbox's package manager"
   (`ports.ts:180-181`). The doc is manager-neutral; the implementations are not. Angular and Vue
   both install fine under npm so this blocks neither — but a pnpm- or yarn-only template would need
   a *driver* change, not just a template.
2. **`allowedHosts` is Vite-specific.** An Angular template targeting E2B needs the equivalent host
   check disabled; locally neither template needs it.

**So the neutrality is real, and the template is not more load-bearing than it looks** — with the
single exception of the `$PORT` contract above, which is one line per framework and now written
down.

---

## 3. The preview's origin, and a security precondition on shipping previews

Zana's product is running code a language model wrote, and §1 establishes that the way a user sees
it is an iframe. That makes the preview's **origin** a load-bearing design decision rather than an
implementation detail. Stated explicitly, as asked, and then tested live against the running daemon.

### The three origins are distinct

| | Origin |
|---|---|
| Studio | `http://localhost:5273` |
| Daemon | `http://127.0.0.1:5473` |
| **Preview (this driver)** | **`http://127.0.0.1:<ephemeral port>`** — e.g. `http://127.0.0.1:49661` |

A web origin is scheme + host + **port**, so an ephemeral-port preview is a different origin from
both, every time, by construction. The preview is never served from Studio's origin, never from the
daemon's, and its port is never on `JINI_ALLOWED_ORIGINS`.

### Live proof of where the boundary currently holds — and where it does not

Four read-only `GET /api/agents` requests against the daemon actually running on :5473 (re-run and unchanged after commit `7b26366`, "Narrow the daemon's origin allow-list to Studio only" — narrowing the list does not touch either bypass below):

| Request | Result |
|---|---|
| `Origin: http://localhost:5273` (Studio, allow-listed) | **200** |
| `Origin: http://evil.example` (remote) | **403** |
| `Origin: http://127.0.0.1:49661` (**a preview origin**) | **403** |
| **No `Origin` header at all** | **200** |

The 403 for a preview origin is real and traceable: `isAllowedBrowserOrigin` compares the origin's
port against the daemon's allowed ports and returns false on a mismatch
(`origin-validation.ts:212-213`). **A browser page served from the preview cannot reach the daemon.**

**But distinct origin is necessary and nowhere near sufficient**, for two independent reasons — one
in the guard, one underneath it.

**(a) The guard passes anything that omits `Origin`.** `isLocalSameOrigin` returns `true`
immediately when the header is absent and the `Host` is an allowed local host
(`origin-validation.ts:243-244`) — the 200 above. This is not a bug; the module's own doc calls
itself a "same-origin decision" for a locally-bound server (`origin-validation.ts:218-227`), not an
authentication mechanism. It defends against *other browser origins*, and nothing else. Generated
**server-side** code — the Vite process itself, or any script the agent writes and runs — omits
`Origin` trivially and is through. No origin policy can close this, because the caller is not a
browser.

**(b) Even configuring a token does not close it.** Two findings, both from source:

1. **`JINI_API_TOKEN` unset means no gate exists at all.** `registerApiBearerAuthMiddleware` returns
   before registering anything when no token is configured (`api-security-middleware.ts:144`), which
   its own `@returns` states outright: *"Registers zero middleware (a deliberate no-op, not a bug)
   when no token is configured"* (line 137). The daemon running right now has it unset.
2. **With a token set, loopback peers still skip the check.** `trustLoopbackPeers` defaults to
   `true` (`api-security-middleware.ts:147`), and the gate short-circuits for any loopback socket
   address without a proxy-forwarding header (line 170). The middleware's own doc names the exact
   situation Zana is creating: set it `false` *"for any deployment where a process other than a
   trusted local client can open a loopback connection to this daemon"*, and again at line 168,
   *"which is also the correct setting for any host where an untrusted co-resident process can reach
   the port."* **A sandboxed generated app is precisely an untrusted co-resident process.**

**And it cannot currently be set from Zana.** `compose-jini-kernel.ts:310-316` constructs the
middleware's deps with only `tokenConfig` and `env` — `trustLoopbackPeers` is never threaded, and
nothing anywhere in Jini passes it (verified by grep across all packages). So no
`createLocalNodeDaemon` configuration reaches it. Closing this needs a change **in Jini**, not in
Zana's config.

### The plain answer

> **The daemon needs authentication before generated code is executed, and a bearer token alone is
> not enough — it also needs `trustLoopbackPeers: false`, which `@jini-ai/server` does not currently
> expose.** Treat that as a precondition on shipping previews, not as follow-up work.

Stated as a precondition rather than discovered later, which is what was asked. To be precise about
today's risk: this is **not currently exploitable**. Verified independently rather than taken on
report — `grep -niE "<iframe|srcdoc|blob:|\beval\(|new Function\("` across `apps/studio/src`
returns zero hits, so nothing generated executes in a browser yet, and `apps/server/src/sandbox/` is
not yet mounted, so nothing generated executes as a process either. **This work is what changes the
second half, and the Studio iframe of §1 is what changes the first.** The gap opens the moment either
lands, which is why it is recorded here rather than in a later review.

### Rules that keep the browser half closed

The 403 above depends on one fact and nothing else: **the preview's port is not on the daemon's
allow-list.** Three rules preserve that, and all are cheap now and awkward later:

1. **Never add a preview origin to `JINI_ALLOWED_ORIGINS`.** It is ephemeral per boot, so there is
   no legitimate reason to — and doing it to "make preview work" would hand generated code the
   daemon's full API from inside the user's browser.
2. **Never set `JINI_WEB_PORT` to a preview port.** `allowedBrowserPorts` folds it into the allowed
   set (`origin-validation.ts:100-111`), which is the same hole by a different route.
3. **Serve previews only from their own ephemeral loopback port** — never from Studio's dev server,
   never from a daemon route, never via `srcdoc`/`blob:`/`data:` in a Studio page. `srcdoc` and
   `blob:` inherit or alias the embedding origin, which would put generated code *inside* Studio's
   allow-listed origin and defeat the entire boundary. The iframe must point at
   `http://127.0.0.1:<port>` and nothing else.

Rule 3 is the one most likely to be violated by accident, because `srcdoc` is the obvious way to
preview a generated page and it is exactly wrong here.

### What this means for the E2B driver

The swap changes the answer. E2B previews are `https://<forwarded-public-host>` (§1) — a genuinely
remote origin, which closes the browser path more firmly than a loopback port does. But it does not
touch (a): code inside the microVM has no route to a developer's `127.0.0.1:5473`, so on E2B the
process path is closed by network topology rather than by policy. **That is another thing the
Firecracker swap buys that the local driver cannot**, and it belongs in the swap's ledger in §6.

---

## 4. The finding, checked line by line

The plan's finding 2 holds. It is one of the better-supported claims in that document, and the two
places it is imprecise both make the recommendation *more* work, not less.

| Plan's claim | Verdict | Evidence |
|---|---|---|
| `@jini-ai/sandbox` exists; description is "boot an environment, mount files, install deps, run commands, preview, and tear down — behind one interface with a driver-neutral core" | **True, verbatim** | `packages/sandbox/package.json` `description` — quoted exactly |
| 1,126 LOC | **True, exactly** | non-test `src/`: core 328 (`ports.ts` 237 + `errors.ts` 59 + `index.ts` 32) + e2b 798 = 1,126 |
| `./core` is a 237-line port: boot, `mountFiles`, `installDependencies`, `startProcess`, `getPreview`, `onFileChange`, `teardown` | **True** | all nine verbs at `core/ports.ts:145-216`; `ports.ts` is 237 lines (the *file*; the `SandboxProviderPort` interface itself is 3) |
| `SandboxProviderPort` is the seam; `BootOptions = { template?: string }` | **True** | `core/ports.ts:235-237`, `223-226` |
| E2B Firecracker microVM driver | **Exists and is complete in code — but has never been run.** See §4.1 | `e2b/provider.ts:73-89`; 798 non-test LOC, 1,132 test LOC across 8 files |
| `default-vite-react-template.ts` is real | **True, and unusable as an import.** See §4.2 | `e2b/default-vite-react-template.ts:137-146` |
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

### 4.1 The E2B driver has never touched a real sandbox

`README.md:193-197` and `wrap-e2b-sandbox.ts:128-138` both disclose it: no E2B credentials were
available while building the adapter, `listFiles`'s assumption that `EntryInfo.path` is absolute is
flagged as inferred-not-confirmed, and `provider.ts:1-9` records that the one file importing the
SDK "carries no dedicated unit test of its own."

This does not weaken the Stage 5a recommendation — it sharpens what the swap buys. "Swap in
Firecracker later without touching a caller" is true of the *call sites*. It is not "swap in a
proven backend": the E2B driver is well-written and heavily unit-tested against a fake, and
unexecuted. Budget an integration pass against real E2B when hosted execution arrives. That is a
day, not a rewrite — but it is not zero, and the plan reads as though it were.

### 4.2 Two traps in the template the plan missed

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

## 5. What was built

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

## 6. The driver swap path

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
- **The swap closes a hole this driver cannot.** E2B previews are a remote origin over HTTPS, and
  code inside the microVM has no route to a developer's `127.0.0.1:5473` at all — so the
  process-level path to the daemon that §3(a) shows no origin policy can close is closed on E2B by
  network topology. Recorded here because it is a real benefit of the swap that has nothing to do
  with call sites, and because it means **§3's authentication precondition is a precondition for
  the local driver specifically**, not for previews forever.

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
4. **The E2B driver is unproven at runtime** (§4.1). Budget an integration pass.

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

## 7. A decision the plan did not surface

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

## 8. Wiring the coordinator must do (files this agent does not own)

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

## 9. Does the Stage 5a recommendation still hold?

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
adapter exists but has never been run (§4.1), so it costs one adapter *plus an integration pass*.
And "the reference template" cannot be imported and would fail 5a's own acceptance criterion if
copied verbatim (§4.2). Neither changes the decision; both change the estimate.

**On the deadline framing** — "the expensive thing is cheap right now and expensive later" — this is
right, but the mechanism deserves restating, because the cheap part is not the one it sounds like.
Writing the local driver was not expensive and would not have been expensive later either. What
would have become expensive is the discipline: every caller reaching a preview process directly,
every place assuming a loopback URL, every hardcoded port. Taking the port now costs one indirection
and buys the constraint that those call sites cannot be written. §6's item 1 — treat
`PreviewTarget.url` as opaque — is that same discipline for the one thing the port deliberately
does not enforce, and it is worth writing down while Zana has one caller instead of ten.

---

## 10. Handoff contract

**Inputs used.** `Jini/packages/sandbox/` (`package.json`, `README.md`, all of `src/core/` and
`src/e2b/`, `src/core/__tests__/loads-without-driver.test.ts`, `dist/core/index.js`);
`Jini/packages/sidecar/src/{port.ts,types.ts,index.ts}`; `Zana/apps/server/{package.json,
tsconfig.json,setup-links.sh,src/main.ts}`; `Zana/{package.json,tsconfig.base.json,vitest.config.ts,
pnpm-workspace.yaml,.gitignore}`; `12-server-reuse-plan.md` §0, §6, §7.3.

**Output.** `apps/server/src/sandbox/**` — 1,030 LOC + 526 test LOC, 61 tests passing, `tsc --noEmit`
clean, Stage 5a acceptance verified end to end against a real Vite dev server.

**Risks.** (1) **Blocking on previews: the daemon authenticates nobody, and a bearer token alone
would not fix it — `trustLoopbackPeers: false` is also required and `@jini-ai/server` does not expose
it (§3).** (2) Every preview URL dies on a server restart and nothing persists app↔port; "the site is
up at a URL" survives exactly until the next restart until Stage 5b lands (§1). (3) The E2B driver is
unexecuted; the swap is cheap but not free. (4) `PreviewTarget.url` shape differs between drivers and
nothing enforces opacity at the type level — a caller *can* hardcode loopback. (5) Jini intends to
ship its own `./local` adapter (§7). (6) `fs.watch` recursive latency is platform-dependent; the
self-write suppression window is a heuristic. (7) Process-group termination is POSIX-only.

**Not verified.** Browser-side HMR over the websocket (module re-serving was verified).
`installDependencies` against the real npm registry inside the unit suite — exercised only in the
manual end-to-end run above. Windows behaviour of any kind.

**Suggested next assignee.** Programmer, for the four wiring lines in §8 — but **§3's precondition
gates mounting the preview in Studio, not the wiring itself**, so the module can land while the
daemon-authentication question is resolved. Security Agent owns that question; it needs a decision
from whoever owns the Jini relationship, since `trustLoopbackPeers` has to be exposed upstream.
Software Architect returns for Stage 5b — the app registry is bucket (d), needs its own ADR, and
`daemon-supervisor.ts` generalized to a keyed pool is its starting point, not this port.
