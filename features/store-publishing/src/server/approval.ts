import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { prepareDisplayClaim } from '@jini-ai/agent-door';
import { z } from 'zod';
import { effects, type Effect } from '../index.ts';
import { digest, type State } from './migrations.ts';

export const buildSchema = z.strictObject({
  buildHash: digest, buildNumber: z.number().int().positive(), sourceRevision: digest,
  identifier: z.string().regex(/^org\.fixture\.[a-z0-9]+$/), profile: z.literal('store'),
  format: z.enum(['aab', 'ipa']), attachmentId: z.uuid(),
});
export type Build = z.infer<typeof buildSchema>;
export type Tab = {
  origin: string; tabId: string; pageRevision: string; accountRef: string; appId: string;
  pending: Effect[]; handoff: boolean;
};
export type Plan = {
  ownerId: string; windowId: string; state: State; effect: Effect; target: 'internal-draft' | 'internal-testers' | 'processing';
  build: Build; tab: Tab;
};
export type Card = { title: string; description: string; binding: { planId: string; appId: string } };

/** Only the card crosses the UI boundary. The corresponding single-use claim stays in the host closure. */
export function prepare(plan: Plan, now = Date.now) {
  const claim = prepareDisplayClaim<Plan>({ plan, ttlMs: 90_000, equals: isDeepStrictEqual }, { newId: randomUUID, now });
  const { effect, build, state, target } = plan;
  const card: Card = {
    title: effects[effect] + '?',
    description: ['Fixture only', state.credential.accountRef, state.appId, build.identifier,
      build.format.toUpperCase() + ' ' + build.buildNumber, 'SHA-256 ' + build.buildHash,
      'Source ' + build.sourceRevision, build.profile, target,
      effect === 'group' ? 'Internal testers gain access.' : 'No tester distribution or public release.'].join(' · '),
    binding: { planId: claim.id, appId: state.appId },
  };
  return { card, close: claim.close, claim(current: Plan, decision: 'confirm' | 'deny') {
    const result = claim.claim({ current, decision });
    if (result.ok) return { requestId: result.requestId, plan: result.plan };
    if (result.reason === 'consumed') throw new Error('Approval already consumed.');
    if (result.reason === 'denied') throw new Error('Store action declined.');
    throw new Error('Approval expired or changed.');
  } };
}
