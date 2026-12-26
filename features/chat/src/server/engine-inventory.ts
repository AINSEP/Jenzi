import { randomUUID } from 'node:crypto';
import { channel } from 'node:diagnostics_channel';
import {
  AGENT_DEFS, detectAgentsStream,
  runtimeSupportsExternalTools, runtimeSupportsSubagents,
  type AgentDetectionModelOptions, type DetectedAgent, type NativeAgentRuntime, type ProbedAgentModels,
} from '@jini-ai/agent-runtime';
import type { NativeCapabilities, RuntimeAgentDef } from '@jini-ai/core/contracts/agents';
import { permissionLabels } from '../agent-permissions.ts';
import { opencodeEngineId, type AgentInventory, type EngineSelection } from '../contract.ts';
import { openCodeHome } from './engine-admission.ts';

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

function fullAccessReason(capabilities: NativeCapabilities | undefined) {
  const keys = Object.keys(permissionLabels) as (keyof NativeCapabilities)[];
  const missing = keys.filter(key => capabilities?.[key] !== true).map(key => permissionLabels[key][0]);
  if (!missing.length) return;
  const switches = new Intl.ListFormat('en', { type: 'conjunction' }).format(missing);
  return `This adapter requires full CLI access. In Agent permissions, turn on ${switches}.`;
}

/** Detection is independent of authority. Do not let an unknown CLI inherit full access. */
export function unsupportedReason(def: RuntimeAgentDef | null, capabilities?: NativeCapabilities): string | undefined {
  if (!def) return 'This CLI has no registered Jini adapter.';
  if (!runtimeSupportsExternalTools({ def }) && !def.mcpHttp) return 'This CLI cannot connect to the Jenzi tool bridge.';
  if (def.id === opencodeEngineId) return; // OpenCode uses a separate profile-owned config.
  if (def.fullCliAccessOnly) return fullAccessReason(capabilities);
  if (!def.supportsNativeToolAccess) return 'This adapter cannot enforce Jenzi’s native tool permissions.';
  if (!canRunBoundedChat(def)) return 'This adapter has no verified run-scoped Jenzi tool bridge.';
}

function defaultModel({ catalog, defaultModelResolution }: Pick<ProbedAgentModels, 'catalog' | 'defaultModelResolution'>) {
  if (defaultModelResolution?.status === 'resolved') return defaultModelResolution.id;
  return catalog?.models.find(model => model.identityKind === 'concrete')?.id;
}

/** Preserve explicit model/effort and leave an unresolved choice to Jini's selection validation. */
export async function resolveEngineSelection(selection: EngineSelection,
  runtime: Pick<NativeAgentRuntime, 'getAgentDef' | 'probeAgentModels'>, configuredEnv?: Record<string, string>): Promise<EngineSelection> {
  if (selection.model && selection.model !== 'default') return selection;
  const def = runtime.getAgentDef({ id: selection.agentId });
  if (!def) return selection;
  const model = defaultModel(await runtime.probeAgentModels({ def }, { configuredEnv }));
  return model ? { ...selection, model } : selection;
}

/** Only picker data crosses the loopback boundary, never launch paths, CLI environment or adapter functions. */
function pickerRow(agent: DetectedAgent, def: RuntimeAgentDef | null, capabilities?: NativeCapabilities): AgentInventory {
  const { id, name, available, authStatus, models, modelCatalog, defaultModelResolution } = agent;
  const levels = def?.deriveReasoningOptions?.({ models });
  return { id, name, available, authStatus, models, unsupportedReason: unsupportedReason(def, capabilities),
    defaultModel: defaultModel({ catalog: modelCatalog, defaultModelResolution }),
    supportsNativeToolAccess: def?.supportsNativeToolAccess, fullCliAccessOnly: def?.fullCliAccessOnly,
    supportsSubagents: !!def && runtimeSupportsSubagents({ def }),
    supportsConcreteModelSelection: def?.supportsConcreteModelSelection,
    reasoningOptions: levels?.length ? levels : agent.reasoningOptions ?? def?.reasoningOptions,
    defaultReasoning: def?.defaultReasoning, reasoningInModelId: def?.reasoningInModelId };
}

export function ambientConfigMessage(names: string[]) {
  return 'Ambient OpenCode config overrides are not allowed: ' + names.join(', ') + ' [NATIVE_AMBIENT_CONFIG]';
}

export async function scanEngineInventory({ runtime, profile, signal, rescan, onAgent, ambientOpenCodeConfig = [],
  openCodeEnv, preferredAgentId, capabilities }: {
  runtime: NativeAgentRuntime; profile: string; signal: AbortSignal; rescan: boolean;
  onAgent?: (row: AgentInventory) => void; ambientOpenCodeConfig?: string[]; openCodeEnv?: Awaited<ReturnType<typeof openCodeHome>>;
  preferredAgentId?: string | null; capabilities?: NativeCapabilities;
}, { detect = detectAgentsStream, probe }: { detect?: typeof detectAgentsStream; probe?: Probe } = {}) {
  if (ambientOpenCodeConfig.length) {
    throw new Error(ambientConfigMessage(ambientOpenCodeConfig));
  }
  const scanId = randomUUID();
  const processes = new Map<string, number>();
  const configuredEnvByAgent: Record<string, Record<string, string>> = { [opencodeEngineId]: openCodeEnv ?? await openCodeHome(profile) };
  const detected = detect({}, { force: rescan, signal, state: runtime.state, env: runtime.hostEnv,
    configuredEnvByAgent, ...(preferredAgentId ? { preferredAgentIds: [preferredAgentId] } : {}),
    probeAgent: probe,
    discoveryPolicy: {
      admitAgent: () => true,
      allowProbe: ({ def, stage }) => stage === 'version' || !unsupportedReason(def, capabilities) ||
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
  const outstanding = new Set(AGENT_DEFS.map(def => def.id));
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
      const row = pickerRow(agent, runtime.getAgentDef({ id: agent.id }), capabilities);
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
