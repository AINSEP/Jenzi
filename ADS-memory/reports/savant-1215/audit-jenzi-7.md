# Savant audit 7 - security audit of the shell's local server (report only)

- Kind: audit. No source file was changed; this report is the only deliverable.
- Checkout audited: branch `savant/jenzi-7-c1215` at `9a6ef10` (the CI checkout). The dispatch note's
  base SHA (`83e1a8b`) is not this checkout, so line numbers below refer to this tree.
- Scope: `apps/shell/server/*.ts|mjs`, `apps/shell/composition/**`, `features/*/src/server/*.ts`,
  `features/plugins/src/*.ts`, `features/ai-providers/src/*.ts`, `features/observability/src/server/*`,
  Electron entry/preloads (`apps/shell/desktop.mjs`, `apps/shell/preview-preload.cjs`,
  `apps/shell/composition/desktop/**`).
- No High finding. 4 Medium, 9 Low, plus a short "already solid" list and a "could not verify" list.

Rating basis: High = remote/untrusted input crosses an owner boundary or secrets leak to an
untrusted party; Medium = a local-adjacent or unauthenticated party gains capability or data the
owner would not expect; Low = defense-in-depth, information disclosure, or needs a pre-existing
weakness.

---

## Medium

### M1. Profile directory is created world-readable, so chat history, app source and design boards inherit the umask

**Evidence**
- `features/apps/src/server/index.ts:67` and `:87-88`, `:101` - `mkdir(dataDir, { recursive: true })`
  with no mode.
- `features/plugins/src/sqlite-store.ts:73-75` - `mkdir(root, { recursive: true })` for
  `<profile>/plugins`, then `openActivationDb(join(root, 'activations.sqlite'))`.
- `features/observability/src/server/log-file.ts:40` - `fs.mkdirSync(dir, { recursive: true })`
  (no mode) for `<profile>/observability`.
- `features/chat/src/server/chat-history.ts:16-18` - `mkdirSync(dataDir, { recursive: true, mode: 0o700 })`
  is too late to help (mkdir does not change an existing directory's mode), and `new DatabaseSync(name)`
  creates `chat-history.sqlite` with the process umask (usually 0644).
- Contrast, same codebase already enforces privacy elsewhere:
  `features/app-backend/src/server/store.ts:20-25` (owner + `0o077` check), `:44` (`mkdir 0o700`),
  `:47` (`open(..., 'wx', 0o600)`); `features/observability/src/server/log-file.ts:35`
  (`appendFileSync(..., { mode: 0o600 })`); `features/secrets/src/server/vault.ts:142`
  (`secrets.json` written `0o600`).

**Concrete attack.** On a shared machine (lab, work laptop with a second account), another local
user reads `~/.jenzi/workspace/chat-history.sqlite` and `~/.jenzi/workspace/plugins/activations.sqlite`,
or copies whole app directories (`<uuid>/files`, `turns.jsonl`, design boards). Chat transcripts can
contain pasted secrets and customer code; app source is customer code by design. `createApi` calls
`bindPlugins` (`apps/shell/server/api.ts:152`) before the chat history opens, so the profile directory
is normally created 0755 first.

**Smallest fix.** One unit: at shell startup (in `startShell`, before `createApi`) create `dataDir`
with `mkdir(..., { recursive: true, mode: 0o700 })` and refuse to continue if `lstat(dataDir).mode & 0o077`
is non-zero (same check app-backend already has). A second unit: pass an explicit mode when opening
SQLite files (`chat-history.sqlite`, `activations.sqlite`) or `chmod 0600` after creation. Test in
`features/apps/__tests__` (a temp profile created with umask 022 ends up 0700).

### M2. Agent CLIs inherit the shell's whole environment, including `JENZI_SECRETS_KEY` and any exported provider tokens

**Evidence**
- `features/chat/src/server/agent.ts:120` - `const env = { ...process.env };` then only
  `CLAUDECODE`, `CLAUDE_CODE_ENTRYPOINT`, `SUBQ_API_KEY`, `OPENCODE_CONFIG`, `OPENCODE_CONFIG_CONTENT`
  are removed (`:121-136`), and this env becomes the native runtime host env at `:137`
  (`createNativeAgentRuntime({ env }, ...)`), including the agent's command shell at `:255`.
- The secrets vault key is read from the environment when present:
  `features/secrets/src/server/vault.ts:43-44`, `features/ai-providers/src/credentials.ts:56-60`
  (`envVarName: 'JENZI_SECRETS_KEY'`).
- Contrast: the other spawn sites already allowlist their env - `expo-phone-lan.ts:123-129`,
  `linked.ts:502-504`, `eas-build.ts:49-52`, `app-task-stage.ts:5-7` (`sanitizedAppEnv`),
  `ainsep-tools.ts:29` (`env: {}`).

**Concrete attack.** The owner launches Jenzi with `JENZI_SECRETS_KEY` exported (the documented
alternative to the key file). An agent turn is steered by prompt injection (a README, a fetched page,
a tool result) into running `env` or `printenv`. The key is now in the transcript, the SSE run frames
(`jenzi_chat_run_frames`) and any trace; combined with the readable `secrets.json` it decrypts every
saved credential (GitHub, Cloudflare, Expo, BYOK keys). The same channel exposes any other exported
secret (`OPENAI_API_KEY`, `GITHUB_TOKEN`, ...) to every engine child, including engines the owner did
not intend to give them to.

**Smallest fix.** One unit in `agent.ts`: build the child env from an explicit allowlist
(`PATH`, `HOME`, `SHELL`, `LANG`, `LC_*`, `TERM`, `TMPDIR`, `XDG_*`) plus the runtime's own additions,
rather than spreading `process.env`; at minimum strip `JENZI_*` and any key matching
`/(_KEY|_TOKEN|_SECRET|_PASSWORD)$/i` (the same predicate `sqlite-trace.ts:93-94` already uses).
Keep `opencodeChildEnv` adding `SUBQ_API_KEY` back for the admitted OpenCode child only. Test in
`features/chat/__tests__`: a runtime built with `JENZI_SECRETS_KEY` in `process.env` does not see it in
the spawned child env.

### M3. Local access is "open" by default on a fresh install (design decision, owner call)

**Evidence**
- `apps/shell/server/local-access.ts:42-46` - the file's *presence* is the latch:
  `let mode: Mode = exists ? 'locked' : 'open';`.
- `apps/shell/server/local-access.ts:109-143` - in `open` mode, any request with no `Origin`
  (every non-browser client: curl, scripts, other apps, agents) and the right `Host` is admitted with
  no token; only `scopedWorkspace`/eval runs and `locked` mode require the launcher key, session
  cookie or MCP bearer (`:134`).
- `apps/shell/server/api.ts:107-109` - the policy is constructed with no lock on a fresh profile.
- The unlock card text itself states the tradeoff: `local-access.ts:93`
  ("Any local process, including an AI agent, will be able to call Jenzi without a token.").

**Concrete attack.** Any program running as the user - a malicious npm postinstall in an unrelated
project, another app, a compromised CLI - calls `POST http://127.0.0.1:5410/api/tools/call`
`{"tool":"agent.reply", ...}` (or `workspace.write_files`, `apps.delete`, terminal routes) with no
headers and drives Jenzi as the owner, including spawning an agent with shell access. The lock
feature exists precisely to stop this, but it is off until the owner turns it on.

**Smallest fix (needs an owner decision).** Flip the default: when `local-access.json` is absent,
start `locked` and show the unlock card on first API use (the latch semantics stay: only the
confirmed mutation changes it). If the owner prefers today's friction-free default, document it as
accepted risk instead. Test: `apps/shell/e2e/shell-session.test.mjs` already exercises locked/open;
add the fresh-profile default assertion.

### M4. Phone preview opens an unauthenticated Expo/Metro dev server to the whole LAN

**Evidence**
- `features/preview/src/server/expo-phone-lan.ts:108` - Metro's port is reserved on `'0.0.0.0'`.
- `features/preview/src/server/expo-phone-lan.ts:122-131` - spawns `expo start --go --lan ...`,
  which serves Metro on all interfaces (the QR only needs the LAN address, `lanAddress()` at `:98`).
- `features/preview/src/server/expo-phone-lan.ts:116-118` - the Board server is also bound to the LAN address.

**Concrete attack.** While the owner runs Phone preview on shared Wi-Fi (cafe, hotel, office), any
other device can reach Metro on port 5418 - fetch the app's JS bundle and source maps (source is
served to the phone unauthenticated by design), and probe Metro/Expo dev endpoints. Whether a given
Metro version allows reading files outside the project through its asset endpoints is version
dependent (unverified here), but bundle/source disclosure alone is real. This is inherent to
`--lan` mode, but binding only the one LAN address (and documenting the exposure in the QR UI) is
strictly better than all interfaces.

**Smallest fix.** One unit: reserve and advertise only `lan` instead of `0.0.0.0` (`:108`), and if
Expo CLI insists on all interfaces, add a prominent UI note "the phone preview is reachable by other
devices on this network" next to the QR. A follow-up unit: `EXPO_OFFLINE`/env is already minimized;
consider a random Metro port per session (already dynamic) and short session lifetime.

---

## Low

### L1. The phone Board API is unauthenticated and bound to the LAN

**Evidence.** `features/preview/src/server/expo-phone-lan.ts:35-40` (`/board` is the only route
check), `:113-118` (bound to the LAN IP), `features/preview/src/server/linked.ts:451` (phone board
handler passes no token), `linked.ts:258-292` (`handleBoard`: the Origin check only runs when an
`Origin` header exists, `:261`; GET returns the board, POST mutates it).

**Attack.** While a linked phone preview runs, any LAN device can
`curl http://<lan-ip>:<port>/board` and `curl -X POST -H 'content-type: application/json' -d '{"type":"add",...}'`.
**Fix.** Require the per-board UUID token that the linked web path already uses (`EXPO_PUBLIC_BOARD_API` can carry it), or check a token header on POST. One unit + a test in `features/preview/__tests__`.

### L2. Plugin surface assets are readable with `Origin: null` from any sandboxed frame when local access is open

**Evidence.** `apps/shell/server/local-access.ts:119-121` - `opaqueAsset` admits `GET /api/plugin-assets/*`
with `Origin: null` and skips the `Sec-Fetch-Site` check; `apps/shell/server/api.ts:792-804` serves any
declared file of an enabled plugin.

**Attack.** Any website can embed `<iframe sandbox="allow-scripts">` and fetch
`http://127.0.0.1:5410/api/plugin-assets/<plugin>/<surface>/<file>` with `Origin: null`; if the serve
headers carry a matching `Access-Control-Allow-Origin` (the code comment at `api.ts:800-801` says the
ACAO is kept), the page reads installed plugin UI code. Needs the plugin/surface/file names and open
mode. **Fix.** Mint a per-surface nonce into the frame URL and require it for the opaque-origin case, or require the launcher header for plugin assets in locked mode only and keep `Origin: null` for the exact launched frame. Unit: `features/plugins/src/__tests__/surfaces.test.ts`.

### L3. Vite's `server.fs.allow` is wider than the UI needs and does not deny `apps/shell/server`

**Evidence.** `apps/shell/server/start.mjs:123-141` - allow includes the whole of
`features/ai-providers` and `features/voice-input`, plus `root` (`apps/shell`); the deny list blocks
every feature's `src/server/**` but not `apps/shell/server/**`, `apps/shell/desktop.mjs` or
`apps/shell/preview-preload.cjs`. `apps/shell/server/local-access.ts:122` serves non-`/api` paths even
in locked mode.

**Attack.** In locked mode, another local process requests `/@fs/<repo>/apps/shell/server/api.ts` or
`/@fs/<repo>/features/ai-providers/src/credentials.ts` from the Vite port and reads server source
without the local-access token (no secrets, but a locked mode that hides the API should not hand out
its source). **Fix.** Narrow `allow` to the exact UI entry points already listed and add
`'**/apps/shell/server/**'`, `'**/desktop.mjs'`, `'**/preview-preload.cjs'` to `deny`. Unit: extend
`apps/shell/__tests__/vite-prebundle.test.ts` or a small policy test.

### L4. `folders.validate` lets an agent probe any absolute path

**Evidence.** `apps/shell/server/composition/slices/chat-folders.ts:16-22` (`validateFolder` stats any
absolute path), `:33` (`folders.validate` is dispatched for agent calls).

**Attack.** The agent (or injected instructions) can test existence/is-directory of `/Users/<name>/.ssh`,
`/etc/shadow`, etc. by the success/error difference. No content is returned.
**Fix.** For agent-initiated calls, require the path to be under the app root or an already attached
folder; keep the picker path open for `folders.pick`. One unit + a test.

### L5. CDP debugging port can be enabled and gives full app control to local processes

**Evidence.** `apps/shell/desktop.mjs:54-71` - `JENZI_CDP_PORT` or `--remote-debugging-port` is honored;
`:74-88` confirms the listener. Default is `off`.
**Attack.** If the owner (or a wrapper script) sets it, any local process - and any browser page that
can reach the port - controls the Electron renderer (read the DOM containing the MCP token in
Settings, invoke preload bridges). **Fix.** Keep the default `off` (already), and show a warning in
the desktop log/UI when enabled; consider requiring an explicit owner toggle instead of an env var.

### L6. Member sign-in rate limit is global per app, not per client

**Evidence.** `features/app-backend/src/server/member-site.ts:55` - `limiter.check({ key: 'member:' + workspaceId })`.
**Attack.** One abusive client exhausts the 10/min budget for every member of the app (denial of
service on sign-in). **Fix.** Key by `workspaceId + clientAddress` (the socket address is already
available) with a second global cap. One unit.

### L7. App tests run untrusted app code with network by design; the "not a sandbox" warning is the only control

**Evidence.** `apps/shell/server/run-app-tests.ts:50-70` (`node --permission --allow-fs-read=cwd`,
`--allow-worker`, network allowed), `apps/shell/server/app-task-stage.ts:5-7` (`sanitizedAppEnv`),
`apps/shell/src/shared/contracts.ts:25` (`appTestWarning`).

**Assessment.** This is honestly documented and the owner approves each run in the owner window
(`apps/shell/server/api.ts:1128-1131`, plus a one-time review token in `app-tests.ts:26-51`). Node's
permission model is not a security boundary against deliberately malicious code (workers, native
addons, network). **Fix (small).** Keep as is, but make the approval card state that tests can read
files under the app copy and use the network; consider `--allow-fs-read` only for the staged tree
(already) and disabling `--allow-worker` for `node --test` (it is only needed for vitest).

### L8. Design upload/capture endpoints trust any admitted local caller in open mode

**Evidence.** `apps/shell/server/api.js` design block `apps/shell/server/api.ts:880-923`;
`features/design/src/server/captures.ts:72-93` (`complete` claims a job by request/view IDs);
`features/design/src/server/preview-shots.ts:65-88`; `local-access.ts:31` exempts these paths from the
JSON content-type check.
**Attack.** In open mode a local process can register a design view (`captures.poll`) and finish a
queued capture with attacker-chosen PNG tiles (validated dimensions only), or read board assets via
`/api/design/asset`. Impact is limited to the owner's own design boards and requires open mode.
**Fix.** If the design frame is the only legitimate caller, bind capture completion to a token minted
into the Design page, like the workspace approval tokens (`api.ts:194-219`). One unit.

### L9. `delete process.env[...]` mutates the parent process environment

**Evidence.** `features/chat/src/server/agent.ts:131-136` deletes `OPENCODE_CONFIG` /
`OPENCODE_CONFIG_CONTENT` from `process.env` (intentional per comment, so Jini's own launch reads see
it gone).
**Impact.** Any later subsystem in the same process that reads these vars (or `opencodeChildEnv`'s
default parameter, `engine-admission.ts:80-81`) sees them gone; this is a global side effect in a
server with many concurrent turns. Not exploitable by itself. **Fix.** Pass a filtered env object to
the runtime and the launch path instead of mutating `process.env`.

---

## Already solid (verified in this checkout)

- **HTTP admission** (`local-access.ts:109-143`, `api.ts:833-881`): exact `Host` match (DNS
  rebinding), exact `Origin` when present, `Sec-Fetch-Site` restricted to `same-origin`/`none`,
  timing-safe comparisons for launcher/cookie/bearer (`:20-25`), cross-port session cookies stripped
  before forwarding (`:126-131`), JSON content-type enforced for bodies (`:27-33`, `api.ts:973-975`),
  request body capped at 512 KB (`api.ts:43-53`).
- **Owner-only action gates**: store fixture (`api.ts:988-1008`), chat edits and local-access
  credentials (`:1009-1038`), shipping/Cloudflare owner forms (`:1039-1065`), run_tests (`:1128-1131`),
  expo dev build (`:1132-1136`), add code checks (`:1137-1140`). Each requires the launcher header,
  exact origin and same-origin fetch, and the launcher key never reaches renderer JS (it is injected by
  the Electron main process, `desktop.mjs:221-229`).
- **Admin routes** for app backend, observability, integrations and skills each repeat the
  host/origin/same-origin/no-authorization gate (`features/app-backend/src/server` via
  `composition/slices/app-backend.ts:88-91`, `composition/observability-routes.ts:100-105`,
  `composition/slices/integrations.ts:89-94`, `composition/slices/skills.ts`).
- **Path policy**: app IDs are UUID-checked everywhere (`features/apps/src/server/index.ts:47-50`),
  source paths are a strict relative regex with no `..`/absolute/backslash (`src/shared/contracts.ts:27-31`),
  Design storage rejects `..`, absolute paths and symlinks component by component
  (`features/design/src/server/store.ts:38-45,122-131`), trash and store paths are realpath-contained
  (`features/trash/src/server/index.ts:37-43`, `features/store-publishing/src/server/paths.ts`),
  plugin files are path-checked twice (`features/plugins/src/manifest.ts:52-55,67-78`,
  `features/plugins/src/admin-surfaces-jini078.ts:15-22`), turn receipts use `O_NOFOLLOW` + realpath
  (`apps/shell/server/turn-changes.ts:26-48`).
- **Child processes**: `execFile` (no shell) everywhere; package installs validate name/version,
  use `--ignore-scripts`, `--` before the spec, and verify the lockfile registry
  (`apps/shell/server/dependencies.ts:7-21,65-104,126-141`); EAS args are fixed
  (`features/preview/src/server/eas-build.ts:140-150`); app tests/checks run in a fresh temp tree with
  a whitelisted env (`app-task-stage.ts`); AINSEP is spawned with `env: {}`.
- **Secrets**: vault values never cross a route (`features/secrets/src/server/index.ts:42`), files are
  `0600`, plaintext is masked to `last4` (`features/ai-providers/src/credentials.ts:77-85`), BYOK keys
  are redacted from provider errors (`features/ai-providers/src/turn.ts:27-49`), the SubQ key is
  removed from the shared env and re-added only to the admitted OpenCode child
  (`features/chat/src/server/agent.ts:123-136`, `engine-admission.ts:80-84`).
- **Logs/traces**: incidents are redacted on write, only the incident header is persisted
  (`composition/observability.ts:29-46`), log files are `0600` and rotated
  (`features/observability/src/server/log-file.ts:35,70-97`), the opt-in SQLite trace refuses files
  inside the profile and collects env secrets as exact redaction values
  (`composition/sqlite-trace.ts:41-58,92-95`), trace capture is metadata-only in CI
  (`features/chat/src/server/turn-trace.ts:26-28`).
- **Electron**: context-isolated preloads with narrow bridges (`preview-preload.cjs`,
  `composition/desktop/*-preload.ts`); every IPC handler validates sender window, main frame and
  exact URL (`desktop.mjs:112-178`, `owner-frame.ts`, `memory-host.ts`); phone capture renders in an
  isolated session with network cancelled, sandbox on, opaque-origin `srcdoc`
  (`composition/desktop/phone-capture.ts:11-60`); React preview iframes are sandboxed without
  `allow-same-origin` (`features/preview/src/react/preview.tsx:135,159`).

## Could not verify (mark these, not the code, as unproven)

The Jini `@jini-ai/*` packages are not installed in this CI checkout (`node_modules/@jini-ai` holds only
`agent-plugins`), so these library-level questions could not be checked here:
- `createLocalSameOriginPolicy` exact semantics (Origin-absent requests, `JINI_*` overrides - Jenzi
  passes `env: {}` at `daemon-http.ts:18-20`, which looks deliberate and safe).
- `hostedJsonRoute` / `daemon` terminal and bridge route defaults, and the per-run bearer check in
  `authenticate` (the shell gates every bridge request at `daemon-http.ts:53-61`).
- `readAdminSurfaceFile` path validation behind `features/plugins/src/admin-surfaces-jini078.ts`.
- `createGuardedFileReader` and `openFileTreeProject` symlink handling inside app source trees.
- `@jini-ai/vibecoding` project-lock behavior used by `projects.ts`.
- `@jini-ai/desktop-host` `BrowserWindow` webPreferences defaults (`contextIsolation`, `sandbox`,
  `nodeIntegration`) used by `openWindow` in `desktop.mjs:92-101`.
- Metro/Expo dev-server endpoints for the current Expo SDK (M4).
- `EnvOrFileKeyring` key-file permissions (`features/secrets/src/server/vault.ts:43-44`).

## Fix plan - small independent units

1. **Profile privacy (M1).** `startShell`: create `dataDir` 0700 and refuse non-private modes; then
   `chmod 0600` on SQLite files after creation. Test: umask-022 temp profile ends 0700.
2. **Agent env (M2).** Replace `{ ...process.env }` in `agent.ts` with an allowlist/filter helper;
   keep `opencodeChildEnv` as the only place that re-adds `SUBQ_API_KEY`. Test: child env has no
   `JENZI_*`/`*_KEY|_TOKEN|_SECRET|_PASSWORD`.
3. **Default lock (M3, owner decision).** Flip the no-file default to `locked`; update the e2e session
   test and the Settings copy.
4. **Phone preview exposure (M4).** Bind `lan` instead of `0.0.0.0`; UI note if Expo still binds all.
5. **Phone board token (L1).** Carry the board token in `EXPO_PUBLIC_BOARD_API` and check it in
   `handleBoard`; test in `features/preview/__tests__`.
6. **Plugin asset nonce (L2).** Mint a nonce per surface URL; check it before the opaque-origin bypass.
7. **Vite allowlist (L3).** Narrow `fs.allow`; add `apps/shell/server` and desktop entry files to
   `fs.deny`.
8. **Folder validation (L4).** Agent calls may only validate attached folders; owner picker unchanged.
9. **Member rate limit (L6).** Key by workspace + client address with a global cap.
10. **Design capture tokens (L8).** Mint a capture token into the Design page and require it on
    `complete`/`fail`.
11. **Env mutation (L9).** Pass a filtered env object; stop deleting from `process.env`.
12. **Docs/warnings (L5, L7).** Surface CDP and test-run risk in the existing UI/log lines.

Each unit is independently shippable and testable; 1-2 are the highest value.
