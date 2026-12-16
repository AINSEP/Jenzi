# Audit: Chrome microphone input does not work in Jenzi

Report only. No source files were edited. No tests, builds, typechecks or linters were run
(owner rule for this run). There is no microphone hardware on this runner, so every conclusion
below is from reading code and is tagged with a confidence level.

- Task: item 19, "Chrome microphone input not working" (owner request 12-08, never diagnosed).
- Checkout: `69c2e60` on `savant/jenzi-19-c1215`.
- Base caveat: the task notes name base `jenzi/real-ai-evals-1211 @ 83e1a8b`. This checkout is not
  that commit (`git merge-base --is-ancestor 83e1a8b HEAD` is false). The two voice-relevant app
  files audited here (`features/voice-input/src/react/voice-jini078.ts`,
  `apps/shell/composition/desktop/speech-host.ts`) are byte-identical between `83e1a8b` and this
  checkout, but the `@jini-ai/voice` pin differs: `0.7.20` at `83e1a8b`, `0.7.12` here
  (`features/voice-input/package.json:14`, `apps/shell/package.json:63`, `pnpm-lock.yaml:1743`).
  All references to the installed voice package's internals below are from 0.7.12.

## 1. Verdict

The microphone never reaches `getUserMedia` when Jenzi is opened in Chrome (browser mode).
Chrome is not blocking it: Jenzi's own voice source is hard-gated on `window.jenziVoice`, an
Electron-preload global that does not exist in a browser tab, so the button renders disabled and
the capture function is never called (`features/voice-input/src/react/voice-jini078.ts:17-23`).
Even in the Electron desktop, the bridge reports unavailable, because production never passes a
transcription port to `bindSpeechHost` (`apps/shell/desktop.mjs:180,218,272` +
`apps/shell/composition/desktop/speech-host.ts:21-24`).

No `Permissions-Policy` header is sent by the shell's local server, so the header is not the
blocker for the chat mic. The iframe `allow` gap and non-loopback origins are real but only affect
microphone use inside previewed app/plugin content, not the assistant dock.

## 2. Code path: mic button -> getUserMedia

| # | Step | Evidence |
|---|------|----------|
| 1 | The dock decides whether to show a mic at all. Jenzi always enables it. | `features/chat/src/react/index.tsx:257` (`voiceInputEnabled: true`); Jini renders the kit's mic in the composer footer (`@jini-ai/admin/dist/shell/components/AssistantDock/assistant-dock-props.js:45-47`, `.../dock-pane-props.js:142`) |
| 2 | Jenzi overrides the mic component; it is mounted only while the assistant dock is open. | `features/chat/src/react/index.tsx:234-237` (`active={open}`) |
| 3 | The port is bound to `JenziMicButton`. | `apps/shell/src/composition/slices/chat.tsx:40` |
| 4 | `JenziMicButton` reads the bridge and picks a source. With no bridge it builds a permanently unavailable source whose `createCapture` throws. | `features/voice-input/src/react/voice-jini078.js` lines 16-25, esp. `17` (bridge), `18-21` (fallback), `22-24` (render) |
| 5 | The bridge is only injected by the Electron main-frame preload, and only when origin + pathname match. | `apps/shell/composition/desktop/speech-preload.ts:3-7`; bundled by `apps/shell/composition/desktop/owner-preload.mjs:13-18` |
| 6 | On mount the button probes availability; `startHold` refuses to open capture unless the probe said available. | `@jini-ai/voice/dist/react/use-push-to-talk.hooks.js:26-34`; `.../push-to-talk-session.js:180-190` (probe), `115-118` (guard) |
| 7 | Pointer down calls `startHold` -> `source.createCapture().start()`. | `@jini-ai/voice/dist/react/PushToTalkMicButton.js:20,27`; `.../push-to-talk-session.js:121-131` |
| 8 | The source checks browser support (getUserMedia + AudioContext) and then the bridge, and the capture calls `getUserMedia({audio:true})`. | `@jini-ai/voice/dist/browser/pcm-capture.js:20-22,149-158` (source), `102-108` (capture; `getUserMedia` is line 108); `@jini-ai/voice/dist/browser/capture-support.js:11-13` |
| 9 | After recording, PCM goes back through the bridge for transcription. | `@jini-ai/voice/dist/browser/pcm-capture.js:139-141` -> `speech-ipc.js` -> `apps/shell/composition/desktop/speech-host.ts:35-46` |

Where the chain stops today:

- Chrome / `pnpm browser` (`apps/shell/server/browser.mjs`): stops at step 4. There is no preload
  in browser mode, so `window.jenziVoice` is `undefined`; `getUserMedia` is never called.
- Electron desktop: steps 4-7 run, but the probe at step 8 resolves unavailable because the port
  inside `bindSpeechHost` is the `unavailablePort` (see cause 2), so `startHold` returns at
  `push-to-talk-session.js:117` and `getUserMedia` is never called either.

## 3. Permissions and headers

### 3a. What the shell's local server actually sends

- The HTTP server is the Vite dev server started in `apps/shell/server/start.mjs:120-152`. Its
  `server` config has no `headers` key. Vite's `server.headers` defaults to `{}`
  (`vite@7.2.4/dist/node/chunks/config.js:20004`), so no `Permissions-Policy`, no
  `Feature-Policy` and no CSP is sent.
- The `/api` middleware (`apps/shell/server/api.ts:835-844`) sets no `Permissions-Policy` either.
  Per-route headers are `Cache-Control`, `Cross-Origin-Resource-Policy`, `X-Content-Type-Options`
  and (ship) `Referrer-Policy` (`apps/shell/server/api.ts:714,906`;
  `apps/shell/server/composition/slices/shipping.ts:66`). None of those affect microphone.
- The Electron main process installs no response-header hook. Its only `webRequest` hook is
  `onBeforeSendHeaders` for the session cookie (`apps/shell/desktop.mjs:205-212`).
- `rg`-equivalent search of the whole repo for `Permissions-Policy|permissions-policy` finds only
  documentation. There is no `allow="microphone"` anywhere either.

Conclusion: with no `Permissions-Policy` header, the microphone's default allowlist is `self`.
The top-level shell document at `http://127.0.0.1:<port>` (or `http://[::1]:<port>`) is allowed.
The missing header is therefore NOT the cause of the chat mic failing. It becomes a cause only if
a future hardening pass adds `microphone=()`.

### 3b. iframe `allow` attributes

Every iframe in the repo is sandboxed and none delegates microphone:

- App preview (srcDoc): `sandbox="allow-scripts allow-forms"` - `features/preview/src/react/preview.tsx:130-134`
- App preview (linked web): same sandbox - `features/preview/src/react/preview.tsx:155`
- Expo approval card: `sandbox="allow-scripts"` - `features/preview/src/react/expo-approval.tsx:10`
- Tool confirmation card: `sandbox="allow-scripts"` - `features/chat/src/react/tool-confirmation.tsx:15`
- Design screen cards: `sandbox=""` - `features/design/src/react/ScreenFrame.tsx:60`
- Plugin surfaces: `sandbox="allow-scripts"`, never `allow-same-origin` -
  `features/plugins/src/surfaces.ts:61`, `features/plugins/src/types.ts:3`

Because these frames have opaque origins (no `allow-same-origin`), the default `self` allowlist
does not match them, so `getUserMedia` inside them is rejected by Permissions Policy. If the
owner's microphone report came from a voice-enabled app under Preview (or a plugin surface), this
is the blocker. The assistant dock itself is in the main frame, so this does not explain the chat
mic.

### 3c. Origin / secure context

- The shell only binds loopback (`apps/shell/server/start.mjs:48-50`), and Chrome treats
  `http://127.0.0.1` and `http://[::1]` as secure contexts, so `navigator.mediaDevices` exists
  there. A non-loopback origin (e.g. a LAN address) is not a secure context; then
  `navigator.mediaDevices` is `undefined` and `supportsMicrophone()` is false
  (`@jini-ai/voice/dist/browser/capture-support.js:11-13`).
- Trap when testing in Chrome: the local-access guard compares the `Host` header with the exact
  origin host, `127.0.0.1:<port>` (`apps/shell/server/local-access.ts:120`). Opening
  `http://localhost:<port>` therefore returns 403 for every request, including the document,
  because the API middleware runs before Vite's HTML middleware. Only the printed
  `127.0.0.1`/`[::1]` URL works. This is not a mic block, but it makes "Chrome doesn't work"
  easy to reproduce for the wrong reason.
- Chrome's own site permission (a previous Deny on 127.0.0.1) and the OS mic permission for
  Chrome itself can also block; those are user state, not repo code.

### 3d. Electron permission handlers

`apps/shell/composition/desktop/speech-host.ts:25-33` allows `media` only when:

- the requesting `WebContents` is the owner window,
- the requesting URL path is one of `pagePaths` (`apps/shell/src/shared/shell-pages.ts:9-13`),
- `details.isMainFrame` is true,
- the check handler's `details.mediaType === 'audio'`, and the request handler's
  `mediaTypes` is exactly `['audio']`.

The policy is correct for the main-frame chat mic, but it is strict: `mediaType` can be
`'unknown'` for some media checks (Electron's own typing, `electron.d.ts:23365-23367`), and any
non-owner frame or non-listed path is denied. Nothing in the repo unit-tests these two handlers,
and the only e2e test stubs `getUserMedia`/`AudioContext`
(`apps/shell/e2e/voice-input.test.mjs:103,110`), so the handlers are never exercised by CI.

## 4. Top 3 likely causes

### Cause 1 - HIGH - In Chrome there is no speech bridge, so the mic can never start capture

Confidence: certain from code.

Evidence:

- `features/voice-input/src/react/voice-jini078.ts:17-23`: `window.jenziVoice` is the only switch;
  without it the source reports `NO_DESKTOP_SHELL_REASON` and `createCapture` throws.
- `apps/shell/composition/desktop/speech-preload.ts:3-7`: the global is exposed only by the
  Electron preload.
- `apps/shell/server/browser.mjs:1-11`: browser mode loads the page in Chromium with no preload.
- `@jini-ai/voice/dist/react/voice-unavailability.js:22,25-38`: the reason is rendered as
  "Voice input needs the Jenzi desktop app - transcription runs on your Mac, never in the cloud."

Impact: in Chrome the button is disabled and `getUserMedia` is never called, even though Chrome
on `127.0.0.1` would allow it. This is the literal "Chrome microphone input does not work".

Fix plan (small, independent units):

1. UI honesty (S): in `JenziMicButton`, treat a missing bridge as inactive - e.g. return `null`
   when `window.jenziVoice` is undefined, or gate `active` at
   `features/chat/src/react/index.tsx:236`. Add a focused unit test with the bridge present and
   absent. Owner decision on whether to hide or keep the disabled affordance.
2. Browser dictation (M, owner decision): if Chrome dictation is wanted, add a browser capture
   path using `createMediaRecorderVoiceSource(transcriber)` from `@jini-ai/voice/browser`
   (`dist/browser/media-recorder-capture.js`) plus a transcription endpoint. Note the current
   product decision is explicitly "No cloud STT"
   (`ADS-memory/reports/plans/providers-voice-terminal.md`, "V1 defaults and exclusions"), so
   this needs the owner's approval before any code.
3. Diagnostics (S): document in the voice feature README that Chrome is unsupported by design,
   with the console checks in section 6.

### Cause 2 - HIGH - The Electron desktop never passes a transcription port in production

Confidence: certain from code.

Evidence:

- `apps/shell/desktop.mjs:180`: `startDesktop({ speechPort } = {})` - optional.
- `apps/shell/desktop.mjs:218`: the port is forwarded to `bindPreviewWindows`.
- `apps/shell/desktop.mjs:272`: `launchDesktop()` calls `startDesktop()` with no port.
- `apps/shell/composition/desktop/speech-host.ts:21-24`: with no port, the host uses
  `unavailablePort`, reporting `no-voice-source` on macOS (or
  `unsupported-platform:<platform>` elsewhere).
- `@jini-ai/voice/dist/desktop/native-speech-ipc.js` (header comment): "the host must select and
  pass a port."
- The only caller that passes a port is the e2e fixture
  (`apps/shell/e2e/voice-input.test.mjs:29`).

Impact: in the packaged desktop app the mic is disabled ("No voice input source is configured")
on macOS even though the bridge, IPC and permission handlers all exist. This is the most likely
reason the owner saw a dead mic in the desktop app, and it also blocks the e2e path from being a
real permission test.

Fix plan:

1. (M) In `launchDesktop`, on `darwin` build the on-device port with
   `buildDefaultTranscriptionPort({ platform: process.platform, host })` from
   `@jini-ai/voice/macos` and pass it as `startDesktop({ speechPort })`. The host needs
   `transcriptionMessages` and `mac: { binaryPath, messages, tempFilePrefix }`
   (`dist/macos/default-transcription-port.d.ts`, `.../native-mac-transcriber.d.ts`); put the
   helper cache under `app.getPath('userData')`.
2. (S) Keep `unavailablePort` on non-darwin, and add a unit test for `bindSpeechHost` with a fake
   `ipcMain`/`session` that proves the default is unavailable and an injected port is used.
3. (S) Surface the OS state: use `systemPreferences.getMediaAccessStatus('microphone')` and
   `askForMediaAccess('microphone')` (Electron `electron.d.ts:14180,14240`) so a TCC denial has
   its own message instead of the generic one.
4. (S) Packaging: add `NSMicrophoneUsageDescription` via `mac.extendInfo` in
   `apps/shell/electron-builder.yml:1-4` (and the audio-input entitlement if the hardened
   runtime is enabled), then smoke-test a packaged build.

### Cause 3 - MEDIUM - The permission/OS layer is untested and can still deny after 1 and 2

Confidence: medium - the handlers look correct, but nothing proves them.

Evidence:

- `apps/shell/composition/desktop/speech-host.ts:25-33` (strict main-frame/audio/owner policy).
- No unit test for speech-host; the e2e stubs `getUserMedia` and `AudioContext`
  (`apps/shell/e2e/voice-input.test.mjs:103,110`) so neither Electron handler is ever invoked.
- `apps/shell/electron-builder.yml:1-4` has no `NSMicrophoneUsageDescription`; a packaged macOS
  app without it cannot show the mic prompt (verify on a packaged build).
- If the mic is ever needed inside a preview/plugin surface, the sandboxed iframes have no
  `allow="microphone"` (section 3b).

Fix plan:

1. (S) Add `apps/shell/__tests__/speech-host.test.ts` (same node:test style as
   `memory-ipc.test.ts`) covering: owner main frame audio -> allowed; preview window -> denied;
   iframe -> denied; video -> denied; unlisted path -> denied.
2. (S) Add `allow="microphone"` to the app preview iframes only if the owner wants voice in
   previewed apps (`features/preview/src/react/preview.tsx:130-134,155`); otherwise document the
   limitation.
3. (S) Handle a TCC denial explicitly (see cause 2, unit 3) and document Chrome's site/OS
   permission reset in the diagnostics.

## 5. Additional findings (lower severity)

- F4 - LOW - `http://localhost:<port>` is rejected by the local-access host check
  (`apps/shell/server/local-access.ts:120`, origin built at `apps/shell/server/start.mjs:50`),
  which returns 403 for every request including the shell document. Chrome users who type
  `localhost` instead of the printed `127.0.0.1` see a completely broken app. Fix: accept both
  loopback spellings (or redirect to the canonical one) in `local-access.ts`, with a unit test.
- F5 - LOW - The mic is rendered only while the assistant dock is open
  (`features/chat/src/react/index.tsx:236`). Not a bug, but it explains "there is no mic" reports.
- F6 - LOW - Stale version comments: `features/voice-input/src/react/voice-jini078.ts:12-13`
  describes "published 0.7.8" behaviour while the tree pins 0.7.12 (and the base branch 0.7.20).
  Re-verify the cancel/late-permission workaround against the pinned version before touching it.
- F7 - LOW - The Jini PCM capture uses the deprecated `ScriptProcessorNode`
  (`@jini-ai/voice/dist/browser/pcm-capture.js` header). Works in Chrome/Electron today; an
  AudioWorklet is a Jini-side follow-up, not a Jenzi fix.
- F8 - LOW - No `Permissions-Policy` header is sent at all. That is fine today (default `self`),
  but nothing pins it. If a hardening pass adds one, it must include `microphone=(self)` or the
  chat mic breaks silently. A comment or test at `apps/shell/server/start.mjs:120` is enough.

## 6. How to confirm each cause quickly (no suite)

1. Chrome: open the printed `http://127.0.0.1:<port>/agent-chat`, open the dock, then in DevTools
   run `typeof window.jenziVoice`, `navigator.mediaDevices`, `window.isSecureContext`. Expected
   today: `'undefined'`, `MediaDevices`, `true` - i.e. Chrome is willing, Jenzi is not asking.
   Also check `chrome://settings/content/microphone`.
2. Desktop: in the Electron devtools run `await window.jenziVoice?.isAvailable()`. Expected today
   on macOS: `{ available: false, reason: 'no-voice-source' }` (cause 2).
3. After cause 2 is fixed, retry and check `System Settings > Privacy & Security > Microphone`
   for the Jenzi/Electron entry (cause 3).

## 7. Suggested fix order

1. Cause 2 unit 1-2 (desktop port + speech-host test) - makes the desktop mic real.
2. Cause 1 unit 1 (hide/disable honestly in Chrome) - cheap and removes the misleading control.
3. Cause 3 unit 1 (permission tests), then packaging unit.
4. F4 (localhost) and the remaining lows.
5. Only with owner approval: browser dictation (cause 1 unit 2) and iframe mic delegation.

Not verified in this run: real Chrome/Electron behaviour with a physical microphone, packaged-app
TCC prompts, and the 0.7.20 voice package internals used by the named base branch.
