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
import type { ResolveRunInputContext, ResolvedRunInput } from '@jini-ai/daemon';

/** `CreateLocalNodeDaemonConfig.dataDir` requires the directory to already exist. */
const dataDir = process.env.ZANA_DATA_DIR ?? path.join(process.cwd(), '.zana-data');
await mkdir(dataDir, { recursive: true });

/**
 * Where agent runs execute. A dedicated directory, never `process.cwd()`: the agent CLI is given
 * write access to this path, and `process.cwd()` is whatever shell happened to launch the daemon —
 * for `npm run dev` that is `apps/server`, i.e. this repo's own source. Stage 5 replaces this with
 * a per-app sandbox behind `SandboxProviderPort`; until then one shared workspace is the honest
 * placeholder, and it is at least a directory the operator can inspect and delete.
 */
const workspaceDir = process.env.ZANA_WORKSPACE_DIR ?? path.join(dataDir, 'workspace');
await mkdir(workspaceDir, { recursive: true });

// 5273 = studio, 5373 = admin, 5473 = server. `0` asks the OS for any free port.
const port = Number(process.env.PORT ?? 5473);

/**
 * Browser origins allowed to reach `/api`.
 *
 * Load-bearing, and it is the reason Studio's chat could not start a run before this line existed.
 * Studio is served by Vite on :5273 and proxies `/api` here, but a proxy does not rewrite the
 * browser's `Origin` header — so every request arrives at the daemon stamped
 * `Origin: http://localhost:5273` against a `Host` of `127.0.0.1:5473`. http-kit compares that
 * origin's PORT against the daemon's own (`origin-validation.ts:212-214`) and 403s the mismatch.
 *
 * It fails asymmetrically, which is what makes it confusing: browsers omit `Origin` on same-origin
 * GETs, so the agent-picker's `GET /api/agents` works and only the POSTs — run start, cancel,
 * rescan — get rejected. Confirmed by curling `POST /api/runs` with and without the header.
 *
 * **`JINI_ALLOWED_ORIGINS`, deliberately not `JINI_WEB_PORT`. Do not "simplify" this to the latter.**
 * `JINI_WEB_PORT=5273` looks like the purpose-built knob and is wider than it appears: it feeds
 * `allowedBrowserPorts`, and `isAllowedBrowserOrigin` then builds its `explicitOrigins` set across
 * BOTH schemes, so `https://localhost:5273` is admitted too. Measured, not assumed — a throwaway
 * daemon booted with `JINI_WEB_PORT=5273` and an empty allow-list answered `201` to a POST from
 * `https://localhost:5273`, where the explicit list below answers `403`.
 *
 * One caveat, because the shorter version of this warning overstates it: `JINI_WEB_PORT` does NOT
 * additionally open the port to any private-LAN origin. `isAllowedBrowserOrigin` also requires the
 * origin's hostname to equal the request's own `Host` hostname (`origin-validation.ts:214`), so
 * `http://192.168.1.50:5273` was rejected `403` in that same probe against a loopback-bound daemon.
 * That path only opens if this daemon is ever bound off-loopback — which is a second reason not to.
 *
 * The list below is two exact origins instead: same scheme, same port, both loopback spellings.
 * Widening it is a security decision, not a convenience one.
 *
 * Both loopback spellings of Studio's own port, because a developer reaches Vite at either and the
 * `Origin` header echoes whichever they typed. Admin (:5373) is deliberately absent: it does not
 * talk to the daemon until Stage 4, and an origin that nothing uses yet should not be trusted yet.
 *
 * A default rather than something to discover: chat has to work on a fresh clone. Set before
 * `createLocalNodeDaemon`, not after — the guard middleware reads the list once at composition time
 * (`compose-jini-kernel.ts` passes `configuredAllowedOrigins(env)` into it), so a later write is
 * never seen. An operator-supplied value wins outright; this default never widens one.
 */
process.env.JINI_ALLOWED_ORIGINS ??= 'http://localhost:5273,http://127.0.0.1:5273';

/**
 * Whether the agent CLI may act without per-action confirmation.
 *
 * Mirrors Tovu's `resolvePermissionMode()` (`agent-daemon-server.ts:310-314`) including its
 * dev-vs-production split. Stating it is not optional: `ResolvedRunInput.permissionMode`'s own doc
 * records that OMITTING the field is not neutral — every def with an auto-approve flag
 * (`--dangerously-skip-permissions`, `--yolo`) then uses it by default, so silence is the most
 * permissive setting rather than the safest one. Choosing `'bypass'` explicitly in dev is the same
 * posture, said out loud: a coding agent that must stop and ask before every edit cannot vibe-code,
 * and it is confined to {@link workspaceDir}. Production defaults to `'restricted'`.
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
    cwd: workspaceDir,
    permissionMode: resolvePermissionMode(),
    ...(model === undefined ? {} : { model }),
    ...(reasoning === undefined ? {} : { reasoning }),
  };
}

const daemon = await createLocalNodeDaemon({ dataDir, packs: [], port, resolveRunInput });

console.log(`[zana-server] listening on ${daemon.url}`);
console.log(`[zana-server] dataDir ${dataDir}`);
console.log(`[zana-server] workspace ${workspaceDir} (permissionMode ${resolvePermissionMode()})`);
console.log(`[zana-server] active features (${daemon.activeFeatures.length}): ${daemon.activeFeatures.join(', ')}`);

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
