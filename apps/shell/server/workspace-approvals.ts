import { randomUUID } from 'node:crypto';
import { createApprovalRegistry, type ApprovalSource, type PendingApproval } from '@jini-ai/agent-door';
import { createWindowExchangeDelivery, type OwnerSurface } from '@jini-ai/daemon/surface-exchanges';
import { createWindowExchangeBinding } from '@jini-ai/daemon/surface-exchanges/window-binding';
import type { WindowEvent } from '../src/shared/contracts.ts';
import { BadRequest } from './bad-request.ts';

type Review = Extract<WindowEvent, { type: 'confirmation' }>;
type Pending = {
  appId?: string; windowId: string; direct?: boolean; signal: AbortSignal;
  render: (windowId: string) => Review;
  card: Omit<PendingApproval, 'id' | 'choices' | 'humanOnly'>;
  answer: (input: Record<string, unknown>) => void;
};
type Viewer = { appId: string; windowId: string; signal: AbortSignal; send: (reviews: readonly Review[]) => void };

interface WorkspaceApprovals {
  approvals: ApprovalSource;
  pendingCount(): number;
  cancelAll(): void;
  set(token: string, ticket: Pending): Promise<void>;
  delete(token: string): boolean;
  watch(viewer: Viewer): Promise<() => void>;
  answer(token: string, input: Record<string, unknown>): Promise<void>;
}

// jini-first: glue — connect existing Jenzi browser windows and one-use card owners to Jini delivery.
export function createWorkspaceApprovals(ownerId: string): WorkspaceApprovals {
  const approvals = createApprovalRegistry('jenzi-workspace');
  const answers = new Map<string, Pending & { auditId: string; withdraw: () => void }>();
  function record(approvalId: string, respondedBy: 'agent' | 'owner', decision: unknown) {
    console.info('[jenzi] Workspace approval answered', { approvalId, respondedBy, decision });
  }
  const memberships = new Map<string, Viewer>();
  // The shell already authenticates its owner requests. Use Jini's private credential
  // for rebind, while retaining the existing window IDs in browser-facing forms.
  const session = { ownerId, sessionId: randomUUID() };
  const binding = createWindowExchangeBinding<typeof session>({ resolveSameOriginOwnerSession: request => request === session ? session : null });
  const windows = new Map<string, Promise<NonNullable<Awaited<ReturnType<typeof binding.register>>>>>();
  const browserIds = new Map<string, string>();

  async function bind(windowId: string, appId?: string, rebind = false): Promise<OwnerSurface> {
    let pending = windows.get(windowId);
    if (!pending) {
      pending = binding.register({ request: session, appId }).then(registration => {
        if (!registration) throw new BadRequest('Could not bind this approval window.');
        browserIds.set(registration.surface.windowId, windowId);
        return registration;
      });
      windows.set(windowId, pending);
    }
    const registration = await pending;
    if (registration.expiresAt <= Date.now() && windows.get(windowId) === pending) {
      windows.delete(windowId);
      browserIds.delete(registration.surface.windowId);
      return bind(windowId, appId, rebind);
    }
    const request = { request: session, windowToken: registration.windowToken };
    const current = await binding.resolve(request);
    if (!current) throw new BadRequest('This approval window expired.');
    if (rebind && current.appId !== appId) {
      const surface = await binding.rebind({ ...request, appId });
      if (!surface) throw new BadRequest('This approval window expired.');
      return surface;
    }
    return current;
  }
  const delivery = createWindowExchangeDelivery<Review, Record<string, unknown>>({
    binding: {
      onRebind: binding.onRebind,
      currentSurface: from => from.appId === undefined ? from : binding.currentSurface(from),
    },
    isActive: from => from.ownerId === ownerId,
    answer({ exchangeId, answer }) {
      const pending = answers.get(exchangeId);
      if (!pending) throw new BadRequest('This approval is no longer active.');
      pending.answer(answer);
      record(pending.auditId, 'owner', answer.decision);
    },
  });
  return {
    approvals,
    pendingCount: () => answers.size,
    cancelAll() {
      for (const [token, ticket] of answers) {
        try { ticket.answer({ windowId: ticket.windowId, decision: 'cancel' }); }
        catch { /* The original request already expired and is unwinding. */ }
        ticket.withdraw();
        answers.delete(token);
      }
    },
    async set(token: string, ticket: Pending) {
      const viewer = memberships.get(ticket.windowId);
      const reconnecting = !viewer || viewer.signal.aborted;
      const current = await bind(ticket.windowId, ticket.appId, reconnecting && ticket.appId !== undefined);
      // A connected window on no app would drop the card, so it moves to the card's app too.
      if (current.appId === undefined && ticket.appId !== undefined) await bind(ticket.windowId, ticket.appId, true);
      ticket.signal.throwIfAborted();
      const pending = { ...ticket, auditId: randomUUID(), withdraw: () => {} };
      answers.set(token, pending);
      const withdraw = delivery.offer({
        exchangeId: token, initiator: { ...current, appId: ticket.appId }, direct: ticket.direct ?? false,
        signal: ticket.signal, render: id => ticket.render(browserIds.get(id) ?? ticket.windowId),
      });
      const unregister = approvals.register({ ...ticket.card, choices: ['approve', 'deny'], humanOnly: true }, ({ decision }) => {
        if (ticket.signal.aborted || answers.get(token) !== pending) return false;
        ticket.answer({ token, windowId: ticket.windowId, decision });
        record(pending.auditId, 'agent', decision);
        return true;
      });
      pending.withdraw = () => { unregister(); withdraw(); };
    },
    delete(token: string) {
      const pending = answers.get(token);
      if (!pending) return false;
      answers.delete(token);
      pending.withdraw();
      return true;
    },
    async watch(viewer: Viewer) {
      const surface = await bind(viewer.windowId, viewer.appId, true);
      if (viewer.signal.aborted) return () => {};
      memberships.set(viewer.windowId, viewer);
      const stop = delivery.watch({ surface, signal: viewer.signal, send: viewer.send });
      return () => {
        if (memberships.get(viewer.windowId) === viewer) memberships.delete(viewer.windowId);
        stop();
      };
    },
    async answer(token: string, input: Record<string, unknown>) {
      const pending = answers.get(token);
      const windowId = input.windowId;
      const member = typeof windowId === 'string' ? memberships.get(windowId) : undefined;
      const from = member && !member.signal.aborted ? member : pending?.windowId === windowId ? pending : undefined;
      if (!pending || !from || (pending.appId === undefined && pending.windowId !== windowId)) {
        throw new BadRequest('This approval is not active in this window.');
      }
      const surface = await bind(from.windowId);
      try { delivery.respond({ exchangeId: token, from: surface, answer: input }); }
      catch (error) {
        if (error instanceof Error && error.message === 'Window exchange unavailable') throw new BadRequest('This approval is not active in this window.');
        throw error;
      }
    },
  };
}
