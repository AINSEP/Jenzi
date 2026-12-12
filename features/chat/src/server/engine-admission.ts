import { opencodeEngineId, opencodeEvalModel, opencodeProfileAdmitted, type EngineId, type EngineSelection } from '../contract.ts';

export { opencodeEngineId, opencodeEvalModel };

/** True only inside the disposable eval profile created by `evals/run.mjs`. */
export function opencodeEvalProfile(env: Record<string, string | undefined> = process.env): boolean {
  return opencodeProfileAdmitted(env);
}

/**
 * Engines the picker may list. OpenCode is hidden everywhere except the
 * isolated eval profile, so an ordinary app keeps its previous inventory.
 */
export function admittedEngineIds(ids: readonly EngineId[], env: Record<string, string | undefined> = process.env): EngineId[] {
  return ids.filter(id => id !== opencodeEngineId || opencodeEvalProfile(env));
}

/**
 * Revalidate a requested engine at the settings and run boundaries.
 * OpenCode requires the eval profile, the exact Savant model and no effort
 * override.
 * @throws {Error} when OpenCode is requested without those conditions.
 */
export function assertEngineSelectionAdmitted({ agentId, model, reasoning }: Pick<EngineSelection, 'agentId' | 'model' | 'reasoning'>,
  env: Record<string, string | undefined> = process.env): void {
  if (agentId !== opencodeEngineId) return;
  if (!opencodeEvalProfile(env)) throw new Error('OpenCode is available only in the isolated eval profile.');
  if (model !== opencodeEvalModel) throw new Error(`OpenCode evals require the exact model ${opencodeEvalModel}.`);
  if (reasoning) throw new Error('OpenCode evals do not support effort switching.');
}
