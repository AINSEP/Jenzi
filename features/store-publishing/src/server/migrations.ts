import { z } from 'zod';
import { stores } from '../index.ts';

export const versionSchema = z.enum(['0.1.0', '0.1.1']);
export const digest = z.string().regex(/^[a-f0-9]{64}$/);
const revision = z.number().int().nonnegative();
export const credentialSchema = z.strictObject({
  ready: z.boolean(), accountRef: z.enum(['fixture-play', 'fixture-apple']), revision: z.uuid().nullable(),
});
export const evidenceSchema = z.strictObject({
  effect: z.enum(['manual', 'draft', 'upload', 'group']), requestId: z.uuid(),
  buildHash: digest, buildNumber: z.number().int().positive(),
  outcome: z.enum(['pending', 'unknown', 'draft', 'processing', 'processed', 'assigned']),
});
const common = {
  appId: z.uuid(), store: z.enum(stores), stateRevision: revision,
  plugin: z.strictObject({ version: versionSchema, digest }).nullable(),
  credential: credentialSchema, evidence: evidenceSchema.nullable(),
};
const legacy = z.strictObject({ schemaVersion: z.literal(1), ...common });
export const stateSchema = z.strictObject({ schemaVersion: z.literal(2), ...common, firstConsoleUpload: z.boolean() });
export type State = z.infer<typeof stateSchema>;

/** Both fixture pins understand v2. A future schema must survive rollback untouched. */
export function migrate(raw: unknown): State {
  const old = legacy.safeParse(raw);
  if (!old.success) return stateSchema.parse(raw);
  const evidence = old.data.evidence;
  return { ...old.data, schemaVersion: 2, firstConsoleUpload: old.data.store === stores[0] && evidence?.outcome === 'draft' };
}
