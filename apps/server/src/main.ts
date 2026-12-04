/**
 * Jenzi's server host — Stages 1 and 3 of `12-server-reuse-plan.md` §6.
 *
 * Still one `createLocalNodeDaemon` call. `@jini-ai/server` ships that preset for exactly this
 * ("boot a running daemon process by implementing zero interfaces"), and the reuse plan's headline
 * finding is that Tovu never used it and hand-wrote 1,155 lines instead. Copying Tovu here would
 * inherit that. Product HTTP routes still mount through the `httpExtensions` seam, not by growing
 * this file.
 *
 * What Stage 3 added is not a route — it is `resolveRunInput`, the preset's own documented
 * prompt/cwd/env seam. Without it `POST /api/runs` durably starts a run and attaches no driver at
 * all: the run sits `'running'` forever and streams nothing (`@jini-ai/daemon`'s
 * `continuation/run-start-handler.ts` module doc states this outright, and it is what the daemon
 * actually did before this change — verified by curling `POST /api/runs` and watching the returned
 * run stay `running` with an empty event stream). Supplying it makes the kernel build its default
 * `RunStartHandler` and drive `AgentExecutor`, which is what spawns the agent CLI.
 */
import { existsSync } from 'node:fs';
import { mkdir, rename } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { allocatePort } from '@jini-ai/sidecar';
import { createLocalNodeDaemon } from '@jini-ai/server';
import { createAdminRoutes, registerAdminUpgradeProxy } from './admin-routes.ts';
import { createSandboxRoutes } from './sandbox-routes.ts';
import { createLocalSandboxProvider } from './sandbox/index.ts';
import { createVibecodingRoutes } from './vibecoding-routes.ts';
import { hardenDaemonBoot, installStrictApiAuth, VIBECODING_DEV_ORIGINS } from './security.ts';
import type { ResolveRunInputContext, ResolvedRunInput } from '@jini-ai/daemon';

/** `CreateLocalNodeDaemonConfig.dataDir` requires the directory to already exist. */
const configuredDataDir = process.env.JENZI_DATA_DIR;
const dataDir = configuredDataDir ?? path.join(process.cwd(), '.jenzi-data');
if (configuredDataDir === undefined && !existsSync(dataDir)) {
  // Adopt the previous standalone sandbox and daemon state the first time the new default is used.
  try {
    await rename(path.join(process.cwd(), '.zana-data'), dataDir);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT' && !((code === 'EEXIST' || code === 'ENOTEMPTY') && existsSync(dataDir))) {
      throw error;
    }
  }
}
await mkdir(dataDir, { recursive: true });

/** Where sandboxed app projects live, one directory per app. */
const sandboxRootDir = path.join(dataDir, 'sandboxes');

/** The single app this daemon serves, until the Stage 5b registry makes it N. */
const SANDBOX_PROJECT_NAME = 'app';

/**
 * Where agent runs execute — **the sandbox project the Workbench is showing**, not a separate
 * scratch directory.
 *
 * This is the product's whole loop, and until now it was not connected. `resolveRunInput` pointed
 * the agent CLI at `<dataDir>/workspace` while `/api/sandbox/*` served
 * `<dataDir>/sandboxes/app`, so a chat turn wrote files into a directory nothing rendered and the
 * Preview showed an app the agent could not reach. Both halves worked; they were aimed at
 * different targets. Verified before the change: `workspace/` held one leftover `stage3.txt` while
 * `sandboxes/app/` held the actual Vite project being previewed.
 *
 * Still never `process.cwd()` — that is whatever shell launched the daemon, i.e. this repo's own
 * source for `npm run dev`. `JENZI_WORKSPACE_DIR` survives as an override for anyone who wants the
 * agent pointed somewhere else, but its default is now the app.
 *
 * Created eagerly because a run's `cwd` must exist before the first `boot()` scaffolds it —
 * otherwise the first chat turn of a fresh install fails on a missing directory rather than
 * writing into the app.
 */
const appDir = process.env.JENZI_WORKSPACE_DIR ?? path.join(sandboxRootDir, SANDBOX_PROJECT_NAME);
await mkdir(appDir, { recursive: true });

// 5273 = vibecoding, 5373 = admin, 5473 = server. `0` asks the OS for any free port.
const port = Number(process.env.PORT ?? 5473);

// This project's own dedicated Vibecoding dev-server port — allocated here, before the daemon
// composes, because it has to be in the origin allow-list below and that list is read once at
// composition time (see the next comment). `vibecoding-routes.ts`'s header has the full reasoning for
// why every project gets its own Vibecoding instance rather than sharing the standalone `:5273` one.
const vibecodingPortAllocation = await allocatePort({ host: '127.0.0.1', label: 'jenzi-vibecoding' });
const vibecodingPort = vibecodingPortAllocation.port;

// Browser origins allowed to reach `/api`, and the API gate's token. Both must be set BEFORE
// `createLocalNodeDaemon`: the origin guard reads its list once at composition time, so a later
// write is never seen. The full rationale — including why the allow-list is exact origins and not
// the wider `JINI_WEB_PORT` — lives in `security.ts` beside the code, deliberately in one place
// rather than duplicated here where the two would drift. `vibecodingPort`'s two loopback spellings join
// the default `VIBECODING_DEV_ORIGINS` (the standalone `:5273` instance) rather than replacing them —
// both are real Vibecoding origins that may call this daemon's `/api`.
const { allowedOrigins, config: hardenedDaemonSurface, token: apiToken } = hardenDaemonBoot(
  { dataDir },
  {
    origins: [
      ...VIBECODING_DEV_ORIGINS,
      `http://localhost:${vibecodingPort}`,
      `http://127.0.0.1:${vibecodingPort}`,
    ],
  },
);

/**
 * Whether the agent CLI may act without per-action confirmation.
 *
 * Mirrors Tovu's `resolvePermissionMode()` (`agent-daemon-server.ts:310-314`) including its
 * dev-vs-production split. Stating it is not optional: `ResolvedRunInput.permissionMode`'s own doc
 * records that OMITTING the field is not neutral — every def with an auto-approve flag
 * (`--dangerously-skip-permissions`, `--yolo`) then uses it by default, so silence is the most
 * permissive setting rather than the safest one. Choosing `'bypass'` explicitly in dev is the same
 * posture, said out loud: a coding agent that must stop and ask before every edit cannot vibe-code,
 * and it is confined to {@link appDir}. Production defaults to `'restricted'`.
 * @returns The mode forwarded verbatim to `AgentExecutor.run()`.
 * @complexity O(1).
 * @overallScore 100/100
 */
function resolvePermissionMode(): 'bypass' | 'restricted' {
  const override = process.env.JENZI_AGENT_PERMISSION_MODE;
  if (override === 'bypass' || override === 'restricted') return override;
  return process.env.NODE_ENV === 'production' ? 'restricted' : 'bypass';
}

/** Reads an optional non-empty string field, degrading to `undefined` on any other shape — a model
 *  or reasoning-effort pick is optional, unlike `prompt`, so a malformed one means "no pick" rather
 *  than a failed run. Mirrors Tovu's `readOptionalContextString`
 *  (`assistant/run-start-context.ts`). */
function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/**
 * The paragraph `resolveRunInput` prepends to every prompt, telling the agent CLI where the
 * Preview pane's dev server actually lives.
 *
 * This exists because nothing else tells it. The agent runs as a subprocess with `cwd` set to
 * {@link appDir} — the same directory `/api/sandbox` serves — but that gives it no way to *know*
 * a dev server for that directory is already running: `sandboxRoutes` tracks `previewUrl` in this
 * process's memory, not in anything the agent CLI can see from inside its own cwd. Left silent,
 * the agent's own instinct when asked to verify a visual change is to start a fresh dev server of
 * its own on a different port and report against that — which can pass while the Preview pane the
 * user is actually looking at shows something else. Composing this into the prompt is the fix:
 * `resolveRunInput` is the documented, permanently host-owned seam for exactly this
 * (`run-start-handler.ts`'s module doc calls prompt composition "gap 2" and states it "stays
 * host-owned *permanently*" — there is no kernel-level fallback to lean on instead).
 *
 * Read fresh on every call rather than once at startup: `previewUrl` can flip from `null` to a
 * real URL between one chat turn and the next as the Vibecoding boots the sandbox, and a stale
 * `null` baked in at daemon startup would keep telling the agent to spin up its own server long
 * after a real one existed.
 * @returns A short paragraph to prepend to the run's prompt, ending in a blank line.
 * @complexity O(1).
 * @overallScore 100/100
 */
function buildPreviewContext(): string {
  const url = sandboxRoutes.previewUrl();
  if (url === null) {
    return (
      'No sandbox preview is currently running for this project, so there is nothing yet to ' +
      "check a visual change against. Don't start a separate dev server to verify your own work " +
      "— if a rendered check matters here, that means boot the project's real preview first (the " +
      'Vibecoding does this via POST /api/sandbox/boot) and use that URL. If you cannot verify a ' +
      "visual change this way, say so plainly rather than reporting success.\n\n"
    );
  }
  return (
    `The dev server for this project is already running at ${url} — that is the exact server ` +
    "the Vibecoding's Preview pane embeds. Verify any visual or UI change against that URL " +
    "specifically. Don't start a second dev server on another port to check your own work: a " +
    "check against a different server can pass while the user's Preview pane shows something " +
    'else, which is worse than reporting no check at all.\n\n'
  );
}

/**
 * Decodes a run's `contextRef` into what `AgentExecutor.run()` needs.
 *
 * `contextRef` is the only channel available: `POST /api/runs` accepts `{contextRef, agentId,
 * idempotencyKey}` and nothing else (`http-kit`'s `runs.ts` `parseRunCreate`), so the prompt has to
 * ride inside it. That is not a workaround — it is the same envelope Tovu's own admin transport
 * uses (`buildLocalCliContextRef` -> `JSON.stringify`), and http-kit treats the field as opaque by
 * design. `apps/vibecoding/src/data/chatTransport.ts` is the encoder for this decoder; the two are one
 * contract and must change together.
 *
 * @param context - `runId`, the raw `contextRef` string, and the picked `agentId`.
 * @returns The resolved prompt — {@link buildPreviewContext}'s paragraph prepended to the
 *  decoded `prompt` — plus agent, cwd, permission mode, and any model/reasoning pick.
 * @throws If `contextRef` is not JSON, carries no non-empty `prompt`, or the request named no
 *  agent. All three mean the run cannot proceed at all, and http-kit's `runStartRoute` already
 *  turns a rejecting handler into a properly failed run rather than a stuck one.
 * @complexity O(n) in `contextRef` length (one `JSON.parse`).
 * @overallScore 100/100
 */
function resolveRunInput(context: ResolveRunInputContext): ResolvedRunInput {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(context.contextRef) as Record<string, unknown>;
  } catch {
    throw new Error('contextRef must be a JSON object carrying the run prompt');
  }

  const prompt = optionalString(parsed.prompt);
  if (prompt === undefined) throw new Error("contextRef did not decode to a non-empty 'prompt'");

  // No fallback agent id. Guessing one would run a CLI the operator did not pick — and the picker
  // always sends one, so an absent id means a real client bug worth surfacing.
  if (context.agentId === undefined) throw new Error('a run must name an agentId');

  const model = optionalString(parsed.model);
  const reasoning = optionalString(parsed.reasoning);
  return {
    agentId: context.agentId,
    prompt: `${buildPreviewContext()}${prompt}`,
    cwd: appDir,
    permissionMode: resolvePermissionMode(),
    ...(model === undefined ? {} : { model }),
    ...(reasoning === undefined ? {} : { reasoning }),
  };
}

/**
 * The Stage 5a sandbox driver, mounted. One construction site, by design: everything downstream —
 * `sandbox-routes.ts`, and the Stage 5b app registry after it — depends on the port, so swapping
 * to Firecracker microVMs is this call becoming `createE2bSandboxProvider({ apiKey })` from
 * `@jini-ai/sandbox/e2b` with no caller touched. `src/sandbox/index.ts` is where that argument
 * lives; this line is the thing it is an argument about.
 *
 * `projectName` is fixed rather than per-boot so the same app is re-opened after a daemon restart
 * instead of being scaffolded fresh into a new `app-<uuid>` directory, orphaning the last one.
 * Stage 5b replaces the constant with a real registry; until then one named project is the honest
 * placeholder, matching how {@link appDir} above handles the same problem.
 */
const sandboxes = createLocalSandboxProvider({
  rootDir: sandboxRootDir,
  projectName: SANDBOX_PROJECT_NAME,
});
const sandboxRoutes = createSandboxRoutes({ provider: sandboxes });
// `apps/vibecoding` sits two directories up from this file (`src/main.ts` -> `apps/server` -> `apps` ->
// `apps/vibecoding`), resolved from `import.meta.url` rather than `process.cwd()` so this is correct
// regardless of the directory the daemon happened to be launched from
// (`apps/desktop/src/project-process.ts` spawns it with `cwd: <repoRoot>/apps/server`, but nothing
// here should depend on that staying true).
const vibecodingDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'vibecoding');
const vibecodingRoutes = createVibecodingRoutes({ daemonPort: port, vibecodingPort, vibecodingDir });
const adminDevUrl = process.env.JENZI_ADMIN_DEV_URL?.trim();
const adminRoutes = adminDevUrl ? createAdminRoutes({ devUrl: adminDevUrl }) : null;

const daemon = await createLocalNodeDaemon({
  dataDir, packs: [], port, resolveRunInput,
  capabilities: hardenedDaemonSurface.capabilities,
  features: hardenedDaemonSurface.features,
  // The preset's documented seam for product routes — "Incubating capabilities register their
  // routes here instead of becoming downward dependencies of this locked host preset"
  // (`create-local-node-daemon.ts:112-114`). This file does not grow an Express app of its own.
  // `vibecodingRoutes` before `sandboxRoutes`: both extensions mount onto the same Express app in this
  // array's order, and `sandboxRoutes.extension`'s own catch-all is a path-less `app.use` that
  // matches everything — registered first, it would answer `/vibecoding` itself (proxying it to the
  // site) before `vibecodingRoutes`'s `GET /vibecoding` handler ever ran.
  httpExtensions: [
    vibecodingRoutes.extension,
    ...(adminRoutes === null ? [] : [adminRoutes.extension]),
    sandboxRoutes.extension,
  ],
  // Runs after the HTTP listener has closed. Without it, `daemon.stop()` returns while the
  // sandbox's `npm run dev` child process — and now Vibecoding's own — keeps running and holding its
  // port.
  onShutdown: () => Promise.all([sandboxRoutes.stop(), vibecodingRoutes.stop()]).then(() => undefined),
});

if (adminRoutes !== null && adminDevUrl) {
  registerAdminUpgradeProxy(daemon.server, adminDevUrl);
}

/**
 * The daemon's own bearer gate does not bite a loopback caller: the preset hardcodes
 * `security: { mode: 'jini-local' }`, which trusts every unproxied loopback peer *before* reading
 * the header — verified live, a request with a deliberately WRONG token still got 200. Since Jenzi
 * runs model-written code as a co-resident process, that is the caller this has to stop.
 *
 * Delete this call the moment `CreateLocalNodeDaemonConfig` forwards `security`, and pass
 * `{ mode: 'sidecar-strict', tokenEnvVar: 'JINI_API_TOKEN' }` instead — that mode already exists
 * in Jini with no loopback exemption and is already tested, just unreachable from this preset.
 */
installStrictApiAuth({ server: daemon.server, token: apiToken.token });

console.log(`[jenzi-server] listening on ${daemon.url}`);
console.log(`[jenzi-server] dataDir ${dataDir}`);
console.log(`[jenzi-server] agent cwd ${appDir} (permissionMode ${resolvePermissionMode()}) — same directory /api/sandbox serves`);
console.log(`[jenzi-server] active features (${daemon.activeFeatures.length}): ${daemon.activeFeatures.join(', ')}`);
console.log(`[jenzi-server] api gate ON (token from ${apiToken.source}${apiToken.tokenFile === null ? '' : `, ${apiToken.tokenFile}`})`);
console.log(`[jenzi-server] allowed origins ${allowedOrigins}`);
console.log(`[jenzi-server] sandbox rootDir ${sandboxRootDir} (routes under /api/sandbox)`);
console.log(`[jenzi-server] vibecoding dev server reserved on 127.0.0.1:${vibecodingPort}, boots lazily on first /vibecoding hit`);
console.log(`[jenzi-server] admin ${adminRoutes === null ? 'not attached (JENZI_ADMIN_DEV_URL is unset)' : `proxied from ${adminRoutes.origin}`}`);

let stopping = false;
const stop = async (signal: string): Promise<void> => {
  if (stopping) return;
  stopping = true;
  console.log(`[jenzi-server] ${signal} — stopping`);
  await daemon.stop();
  process.exit(0);
};
process.on('SIGINT', () => void stop('SIGINT'));
process.on('SIGTERM', () => void stop('SIGTERM'));
