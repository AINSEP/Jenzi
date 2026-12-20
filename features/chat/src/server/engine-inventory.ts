import { randomUUID } from 'node:crypto';
import { channel } from 'node:diagnostics_channel';
import { isAbsolute } from 'node:path';
import {
  AGENT_DEFS, applyAgentLaunchEnv, detectAgentsStream, spawnEnvForAgent, userToolchainBinDirs,
  runtimeSupportsExternalTools, runtimeSupportsSubagents,
  type AgentDetectionModelOptions, type DetectedAgent, type NativeAgentRuntime, type ProbedAgentModels,
} from '@jini-ai/agent-runtime';
import type { RuntimeAgentDef } from '@jini-ai/core/contracts/agents';
import { opencodeEngineId, type AgentInventory, type EngineSelection } from '../contract.ts';
import { configuredEnvForAgent, opencodeProfileAdmitted } from './engine-admission.ts';

const inventoryTrace = channel('jenzi.inventory.cli');
type Probe = NonNullable<AgentDetectionModelOptions['probeAgent']>;
const registryOrder = new Map(AGENT_DEFS.map(({ id }, index) => [id, index]));

/** A fresh repair reads the same final inventory as chat. Never substitute another engine for a saved choice. */
export async function resolveLocalAgentId(saved: string | null, inventory: () => Promise<AgentInventory[]>) {
  return saved ?? (await inventory()).find(row => row.available && !row.unsupportedReason)?.id;
}

/** Creating an app, editing one and repairing a preview all require a scoped bridge. */
export function canRunBoundedChat(def: RuntimeAgentDef | null) {
  return !!def?.supportsNativeToolAccess && !def.fullCliAccessOnly && def.mcpHttp === true &&
    (def.externalMcpInjection === 'claude-mcp-json' || def.externalMcpInjection === 'codex-toml');
}

/** Detection is independent of authority. Do not let an unknown CLI inherit full access. */
export function unsupportedReason(def: RuntimeAgentDef | null): string | undefined {
  if (!def) return 'This CLI has no registered Jini adapter.';
  if (!runtimeSupportsExternalTools({ def }) && !def.mcpHttp) return 'This CLI cannot connect to the Jenzi tool bridge.';
  if (def.id === opencodeEngineId) return; // Separately gated disposable evaluation profile.
  if (def.fullCliAccessOnly) return 'This adapter requires full CLI access and cannot enforce Jenzi’s app permissions. Choose a scoped CLI or a hosted provider.';
  if (!def.supportsNativeToolAccess) return 'This adapter cannot enforce Jenzi’s native tool permissions.';
  if (!canRunBoundedChat(def)) return 'This adapter has no verified run-scoped Jenzi tool bridge.';
}

function defaultModel({ catalog, defaultModelResolution }: Pick<ProbedAgentModels, 'catalog' | 'defaultModelResolution'>) {
  if (defaultModelResolution?.status === 'resolved') return defaultModelResolution.id;
  return catalog?.models.find(model => model.identityKind === 'concrete')?.id;
}

/** Preserve explicit model/effort and leave an unresolved choice to Jini's selection validation. */
export async function resolveEngineSelection(selection: EngineSelection,
  runtime: Pick<NativeAgentRuntime, 'getAgentDef' | 'probeAgentModels'>): Promise<EngineSelection> {
  if (selection.model && selection.model !== 'default') return selection;
  const def = runtime.getAgentDef({ id: selection.agentId });
  if (!def) return selection;
  const model = defaultModel(await runtime.probeAgentModels({ def }));
  return model ? { ...selection, model } : selection;
}

/** Only picker data crosses the loopback boundary, never launch paths, CLI environment or adapter functions. */
function pickerRow(agent: DetectedAgent, def: RuntimeAgentDef | null): AgentInventory {
  const { id, name, available, authStatus, models, modelCatalog, defaultModelResolution } = agent;
  const levels = def?.deriveReasoningOptions?.({ models });
  return { id, name, available, authStatus, models, unsupportedReason: unsupportedReason(def),
    defaultModel: defaultModel({ catalog: modelCatalog, defaultModelResolution }),
    supportsNativeToolAccess: def?.supportsNativeToolAccess, fullCliAccessOnly: def?.fullCliAccessOnly,
    supportsSubagents: !!def && runtimeSupportsSubagents({ def }),
    supportsConcreteModelSelection: def?.supportsConcreteModelSelection,
    reasoningOptions: levels?.length ? levels : agent.reasoningOptions ?? def?.reasoningOptions,
    defaultReasoning: def?.defaultReasoning, reasoningInModelId: def?.reasoningInModelId };
}

export function ambientConfigMessage(names: string[]) {
  return 'Ambient OpenCode config overrides are not allowed in the eval: ' + names.join(', ') + ' [NATIVE_AMBIENT_CONFIG]';
}

export async function scanEngineInventory({ runtime, profile, signal, rescan, onAgent, ambientOpenCodeConfig = [],
  evalEnv = runtime.hostEnv }: {
  runtime: NativeAgentRuntime; profile: string; signal: AbortSignal; rescan: boolean;
  onAgent?: (row: AgentInventory) => void; ambientOpenCodeConfig?: string[]; evalEnv?: NodeJS.ProcessEnv;
}, { detect = detectAgentsStream, probe }: { detect?: typeof detectAgentsStream; probe?: Probe } = {}) {
  const admitted = opencodeProfileAdmitted({ profile, env: evalEnv });
  if (admitted && ambientOpenCodeConfig.length) {
    throw new Error(ambientConfigMessage(ambientOpenCodeConfig));
  }
  const allowed = (id: string) => id !== opencodeEngineId || admitted;
  // Filter neither the registry nor the stream request. Block before any version, auth or catalog
  // subprocess, and separately exclude cached gated rows from the response.
  const scanId = randomUUID();
  const processes = new Map<string, number>();
  const configuredEnvByAgent: Record<string, Record<string, string>> = admitted ? { [opencodeEngineId]: configuredEnvForAgent(opencodeEngineId, evalEnv) } : {};
  const modelContextByAgent: NonNullable<NonNullable<Parameters<typeof detectAgentsStream>[1]>['modelContextByAgent']> = {};
  const cwd = process.cwd();
  const appendPathDirs = userToolchainBinDirs({}, { state: runtime.state, env: runtime.hostEnv });
  // Give Jini the real launch context so an absent executable's cached row cannot
  // suppress probing when that executable is installed or moves on PATH.
  for (const def of AGENT_DEFS) {
    if (!allowed(def.id)) continue;
    const configuredEnv = configuredEnvByAgent[def.id];
    const launch = runtime.resolveAgentLaunch({ def }, { configuredEnv });
    if (!launch.launchPath || !isAbsolute(launch.launchPath)) continue;
    const env = spawnEnvForAgent({ agentId: def.id, baseEnv: { ...runtime.hostEnv, ...def.env } }, { configuredEnv });
    modelContextByAgent[def.id] = { executable: launch.launchPath, cwd, env: applyAgentLaunchEnv({ env, launch }, { appendPathDirs }) };
  }
  const detected = detect({}, { force: rescan, signal, state: runtime.state, env: runtime.hostEnv,
    configuredEnvByAgent, modelContextByAgent,
    probeAgent: probe,
    discoveryPolicy: {
      admitAgent: ({ def }) => allowed(def.id),
      allowProbe: ({ def, stage }) => stage === 'version' || !unsupportedReason(def) ||
        (def.fullCliAccessOnly === true && def.externalMcpInjection === 'env-passthrough'),
      missingVersion: () => 'allow-invocable',
      observeProcess({ def, stage, kind, pid }) {
        const key = String(pid);
        const at = performance.now();
        const event = { scanId, agent: def.id, phase: stage, at };
        if (kind === 'spawn') {
          processes.set(key, at);
          inventoryTrace.publish({ ...event, state: 'start' });
        } else {
          const started = processes.get(key);
          processes.delete(key);
          if (started !== undefined) inventoryTrace.publish({ ...event, state: 'end', elapsedMs: at - started });
        }
      },
    },
  });
  const started = performance.now();
  const outstanding = new Set(AGENT_DEFS.map(def => def.id).filter(allowed));
  const trace = (agent: string, state: 'queued' | 'dispatched' | 'end' | 'cancelled' | 'failed') => {
    const at = performance.now();
    const elapsed = state !== 'queued' && state !== 'dispatched' ? { elapsedMs: at - started } : {};
    inventoryTrace.publish({ scanId, agent, phase: 'inventory', state, at, ...elapsed });
  };
  const rows: AgentInventory[] = [];
  try {
    for (const id of outstanding) trace(id, 'queued');
    for (const id of outstanding) trace(id, 'dispatched');
    for await (const agent of detected) {
      signal.throwIfAborted();
      if (!allowed(agent.id)) continue;
      const row = pickerRow(agent, runtime.getAgentDef({ id: agent.id }));
      rows.push(row);
      onAgent?.(row);
      outstanding.delete(agent.id);
      trace(agent.id, 'end');
    }
  } finally {
    for (const id of outstanding) trace(id, signal.aborted ? 'cancelled' : 'failed');
  }
  // Progress streams in completion order, but the default pick must not depend on CLI latency.
  const order = (item: AgentInventory) => registryOrder.get(item.id) ?? registryOrder.size;
  return rows.sort((left, right) => order(left) - order(right));
}
