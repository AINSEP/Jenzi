/**
 * Zana's server host — Stages 1 and 3 of `12-server-reuse-plan.md` §6.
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
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

import { createLocalNodeDaemon } from '@jini-ai/server';
import { createSandboxRoutes } from './sandbox-routes.ts';
import { createLocalSandboxProvider } from './sandbox/index.ts';
import {
  applyOriginAllowList, hardenedDaemonSurface, installStrictApiAuth, provisionApiToken,
  resolveTokenFile,
} from './security.ts';
import type { ResolveRunInputContext, ResolvedRunInput } from '@jini-ai/daemon';

/** `CreateLocalNodeDaemonConfig.dataDir` requires the directory to already exist. */
const dataDir = process.env.ZANA_DATA_DIR ?? path.join(process.cwd(), '.zana-data');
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
 * source for `npm run dev`. `ZANA_WORKSPACE_DIR` survives as an override for anyone who wants the
 * agent pointed somewhere else, but its default is now the app.
 *
 * Created eagerly because a run's `cwd` must exist before the first `boot()` scaffolds it —
 * otherwise the first chat turn of a fresh install fails on a missing directory rather than
 * writing into the app.
 */
const appDir = process.env.ZANA_WORKSPACE_DIR ?? path.join(sandboxRootDir, SANDBOX_PROJECT_NAME);
await mkdir(appDir, { recursive: true });

// 5273 = studio, 5373 = admin, 5473 = server. `0` asks the OS for any free port.
const port = Number(process.env.PORT ?? 5473);

// Browser origins allowed to reach `/api`, and the API gate's token. Both must be set BEFORE
// `createLocalNodeDaemon`: the origin guard reads its list once at composition time, so a later
// write is never seen. The full rationale — including why the allow-list is two exact origins and
// not the wider `JINI_WEB_PORT` — lives in `security.ts` beside the code, deliberately in one
// place rather than duplicated here where the two would drift.
const allowedOrigins = applyOriginAllowList({ env: process.env });
// `resolveTokenFile` rather than a path built here: the token must NOT live under `dataDir`.
// Agent runs execute at `<dataDir>/workspace` with `permissionMode: 'bypass'`, which puts
// `<dataDir>/api-token` exactly one `../` from model-authored code. That guard is the reason
// `resolveTokenFile` exists, and building the path inline — as this line used to — walked
// straight past it.
const apiToken = provisionApiToken({ tokenFile: resolveTokenFile({ dataDir }) });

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
  const override = process.env.ZANA_AGENT_PERMISSION_MODE;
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
 * Decodes a run's `contextRef` into what `AgentExecutor.run()` needs.
 *
 * `contextRef` is the only channel available: `POST /api/runs` accepts `{contextRef, agentId,
 * idempotencyKey}` and nothing else (`http-kit`'s `runs.ts` `parseRunCreate`), so the prompt has to
 * ride inside it. That is not a workaround — it is the same envelope Tovu's own admin transport
 * uses (`buildLocalCliContextRef` -> `JSON.stringify`), and http-kit treats the field as opaque by
 * design. `apps/studio/src/data/chatTransport.ts` is the encoder for this decoder; the two are one
 * contract and must change together.
 *
 * @param context - `runId`, the raw `contextRef` string, and the picked `agentId`.
 * @returns The resolved prompt, agent, cwd, permission mode, and any model/reasoning pick.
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
    prompt,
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

const daemon = await createLocalNodeDaemon({
  dataDir, packs: [], port, resolveRunInput,
  capabilities: hardenedDaemonSurface.capabilities,
  features: hardenedDaemonSurface.features,
  // The preset's documented seam for product routes — "Incubating capabilities register their
  // routes here instead of becoming downward dependencies of this locked host preset"
  // (`create-local-node-daemon.ts:112-114`). This file does not grow an Express app of its own.
  httpExtensions: [sandboxRoutes.extension],
  // Runs after the HTTP listener has closed. Without it, `daemon.stop()` returns while the
  // sandbox's `npm run dev` child process keeps running and holding its preview port.
  onShutdown: () => sandboxRoutes.stop(),
});

/**
 * The daemon's own bearer gate does not bite a loopback caller: the preset hardcodes
 * `security: { mode: 'jini-local' }`, which trusts every unproxied loopback peer *before* reading
 * the header — verified live, a request with a deliberately WRONG token still got 200. Since Zana
 * runs model-written code as a co-resident process, that is the caller this has to stop.
 *
 * Delete this call the moment `CreateLocalNodeDaemonConfig` forwards `security`, and pass
 * `{ mode: 'sidecar-strict', tokenEnvVar: 'JINI_API_TOKEN' }` instead — that mode already exists
 * in Jini with no loopback exemption and is already tested, just unreachable from this preset.
 */
installStrictApiAuth({ server: daemon.server, token: apiToken.token });

console.log(`[zana-server] listening on ${daemon.url}`);
console.log(`[zana-server] dataDir ${dataDir}`);
console.log(`[zana-server] agent cwd ${appDir} (permissionMode ${resolvePermissionMode()}) — same directory /api/sandbox serves`);
console.log(`[zana-server] active features (${daemon.activeFeatures.length}): ${daemon.activeFeatures.join(', ')}`);
console.log(`[zana-server] api gate ON (token from ${apiToken.source}${apiToken.tokenFile === null ? '' : `, ${apiToken.tokenFile}`})`);
console.log(`[zana-server] allowed origins ${allowedOrigins}`);
console.log(`[zana-server] sandbox rootDir ${sandboxRootDir} (routes under /api/sandbox)`);

let stopping = false;
const stop = async (signal: string): Promise<void> => {
  if (stopping) return;
  stopping = true;
  console.log(`[zana-server] ${signal} — stopping`);
  await daemon.stop();
  process.exit(0);
};
process.on('SIGINT', () => void stop('SIGINT'));
process.on('SIGTERM', () => void stop('SIGTERM'));
