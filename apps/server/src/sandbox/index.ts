/**
 * @module apps/server/src/sandbox
 *
 * Jenzi's adoption of `@jini-ai/sandbox`'s `SandboxProviderPort` — Stage 5a of
 * `12-server-reuse-plan.md` §6.
 *
 * One line mounts it:
 *
 * ```ts
 * const sandboxes = createLocalSandboxProvider({ rootDir: path.join(dataDir, 'sandboxes') });
 * ```
 *
 * `sandboxes` is typed as `SandboxProviderPort`. Everything downstream — the Stage 5b app
 * registry, the preview route, the agent's file writes — depends on that interface and not on
 * this directory. Swapping to Firecracker microVMs is then this one construction site changing to
 * `createE2bSandboxProvider({ apiKey })` from `@jini-ai/sandbox/e2b`, with no caller touched.
 *
 * The one thing a host may want to hand in is `runtime` — which Node and which npm generated apps
 * run on. Omitted, it is resolved from the environment (a pin if one was set, `PATH` otherwise), so
 * `pnpm --filter @jenzi/server dev` needs no ceremony. The desktop shell sets the pin because it
 * ships a Node of its own; see `runtime.ts` for why this directory never names what that is.
 *
 * There is deliberately no HTTP surface here. Stage 5a is "implement the port with a local
 * driver"; routes mount through `composeJiniKernel`'s `onAfterApiRoutes` seam at Stage 4/5b, and
 * putting them here would tie the driver to a transport it should not know about.
 *
 * Note the import path in this directory's source: `@jini-ai/sandbox/core`, never
 * `@jini-ai/sandbox`. The package has no `.` export on purpose — a root barrel would make every
 * consumer load the E2B adapter regardless of subpath, "the enforcement mechanism, not a
 * stylistic choice" (`sandbox/src/core/index.ts:8-11`).
 */
export { createLocalSandboxProvider } from './local-provider.ts';
export {
  PINNED_NODE_BIN_ENV,
  PINNED_NPM_CLI_ENV,
  resolveSandboxRuntime,
} from './runtime.ts';
export type { SandboxRuntime } from './runtime.ts';
export type {
  LocalSandboxProvider,
  LocalSandboxProviderConfig,
} from './local-provider.ts';
export type { LocalSandboxSession } from './local-session.ts';
export { LOCAL_VITE_REACT_TEMPLATE } from './local-template.ts';
