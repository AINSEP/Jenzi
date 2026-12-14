import { realpathSync, statSync, type Stats } from 'node:fs';
import { join, sep } from 'node:path';
import { evalProfilePrefix, opencodeEngineId, opencodeEvalModel, type EngineId, type EngineSelection } from '../contract.ts';

export { opencodeEngineId, opencodeEvalModel };

export type AdmissionInput = {
  /** The actual data directory the host composition is using. */
  profile: string;
  env?: Record<string, string | undefined>;
  uid?: number;
  realpath?: (path: string) => string;
  stat?: (path: string) => Stats;
};

/**
 * Admission is proven from the actual disposable data directory, not an
 * ambient path string: the launcher-named root must realpath to it, carry the
 * disposable prefix, and be owned by this user, with both isolated OpenCode
 * roots present, contained and owned.
 */
export function opencodeProfileAdmitted({ profile, env = process.env, uid = process.getuid?.(),
  realpath = realpathSync, stat = statSync }: AdmissionInput): boolean {
  if (!profile) return false;
  let root;
  try { root = realpath(profile); } catch { return false; }
  if (!root.split(sep).some(part => part.startsWith(evalProfilePrefix))) return false;
  let owner;
  try { owner = stat(root); } catch { return false; }
  if (!owner.isDirectory() || (uid !== undefined && owner.uid !== uid)) return false;
  const named = env.JENZI_EVAL_PROFILE_ROOT;
  if (!named) return false;
  let namedRoot;
  try { namedRoot = realpath(named); } catch { return false; }
  if (namedRoot !== root) return false;
  for (const [name, variable] of [['opencode-data', 'JENZI_EVAL_OPENCODE_DATA'],
    ['opencode-config', 'JENZI_EVAL_OPENCODE_CONFIG']] as const) {
    const value = env[variable];
    if (!value) return false;
    let resolved;
    try { resolved = realpath(value); } catch { return false; }
    if (resolved !== join(root, name)) return false;
    let info;
    try { info = stat(resolved); } catch { return false; }
    if (!info.isDirectory() || (uid !== undefined && info.uid !== uid)) return false;
  }
  return true;
}

/**
 * Launch-only OpenCode provider/config/data environment for discovery and
 * probing. It carries no provider credential.
 */
export function opencodeConfiguredEnv(env: Record<string, string | undefined> = process.env): Record<string, string> {
  return Object.fromEntries(Object.entries({ XDG_DATA_HOME: env.JENZI_EVAL_OPENCODE_DATA,
    XDG_CONFIG_HOME: env.JENZI_EVAL_OPENCODE_CONFIG }).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
}

/**
 * Discovery split: only OpenCode receives the isolated configured env. Codex
 * and every other engine get an empty object, so no credential or root leaks.
 */
export function configuredEnvForAgent(agentId: string, env: Record<string, string | undefined> = process.env): Record<string, string> {
  return agentId === opencodeEngineId ? opencodeConfiguredEnv(env) : {};
}

/**
 * Environment for one admitted OpenCode child only.
 * The SubQ credential is added here, never to the shell-wide environment.
 * `OPENCODE_CONFIG_CONTENT` is deliberately left untouched: the host generates
 * the scoped bridge/instruction config at launch, and only that config may be
 * preserved. Native restrictions come from the `restricted` launch policy.
 * The credential value is intentionally not logged.
 *
 * @param {Record<string, string | undefined>} base The runtime host environment.
 * @param {string} [credential] The allowlisted SubQ key, if the owner provided it.
 * @param {Record<string, string | undefined>} [env] The launcher roots.
 * @returns {Record<string, string | undefined>} A merged child environment.
 */
export function opencodeChildEnv(base: Record<string, string | undefined>, credential?: string,
  env: Record<string, string | undefined> = process.env): Record<string, string | undefined> {
  const roots = Object.fromEntries(Object.entries(opencodeConfiguredEnv(env)).filter(([, value]) => value !== undefined));
  return { ...base, ...roots, ...(credential ? { SUBQ_API_KEY: credential } : {}) };
}

/**
 * Engines the picker may list. OpenCode is hidden everywhere except the
 * isolated eval profile, so an ordinary app keeps its previous inventory.
 */
export function admittedEngineIds(ids: readonly EngineId[], admission: AdmissionInput): EngineId[] {
  const admitted = opencodeProfileAdmitted(admission);
  return ids.filter(id => id !== opencodeEngineId || admitted);
}

/**
 * Revalidate a requested engine at the settings and run boundaries.
 * OpenCode requires the isolated profile, the exact Savant model on a run and
 * no effort override.
 *
 * @param {{ agentId: string, model?: string, reasoning?: string }} selection
 * @param {AdmissionInput & { requireModel?: boolean }} admission
 * @throws {Error} when OpenCode is requested without those conditions.
 */
export function assertEngineSelectionAdmitted({ agentId, model, reasoning }: Pick<EngineSelection, 'model' | 'reasoning'> & { agentId: string },
  admission: AdmissionInput & { requireModel?: boolean }): void {
  if (agentId !== opencodeEngineId) return;
  const { requireModel = true, ...profileAdmission } = admission;
  if (!opencodeProfileAdmitted(profileAdmission)) throw new Error('OpenCode is available only in the isolated eval profile.');
  // A picker save is a draft, not a run: it may briefly carry the inventory's
  // default while the exact model is being chosen. A run always requires the
  // exact model, and the eval reads the final saved value back before sending.
  if (requireModel && model !== opencodeEvalModel) throw new Error(`OpenCode evals require the exact model ${opencodeEvalModel}.`);
  if (reasoning) throw new Error('OpenCode evals do not support effort switching.');
}
