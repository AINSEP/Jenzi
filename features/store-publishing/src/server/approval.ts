import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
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
  const stored = structuredClone(plan);
  const { effect, build, state, target } = stored;
  const expires = now() + 90_000;
  let spent = false;
  const card: Card = {
    title: effects[effect] + '?',
    description: ['Fixture only', state.credential.accountRef, state.appId, build.identifier,
      build.format.toUpperCase() + ' ' + build.buildNumber, 'SHA-256 ' + build.buildHash,
      'Source ' + build.sourceRevision, build.profile, target,
      effect === 'group' ? 'Internal testers gain access.' : 'No tester distribution or public release.'].join(' · '),
    binding: { planId: randomUUID(), appId: state.appId },
  };
  return { card, claim(current: Plan, decision: 'confirm' | 'deny') {
    if (spent) throw new Error('Approval already consumed.');
    spent = true;
    if (decision !== 'confirm' || now() >= expires || !isDeepStrictEqual(current, stored)) throw new Error('Approval expired or changed.');
    return { requestId: card.binding.planId, plan: stored };
  } };
}
