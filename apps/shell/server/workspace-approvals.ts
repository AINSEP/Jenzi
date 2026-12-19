import type { WindowEvent } from '../src/shared/contracts.ts';
import { BadRequest } from './project-tools.ts';

type Review = Extract<WindowEvent, { type: 'confirmation' }>;
type Pending = {
  appId?: string; windowId: string; direct?: boolean;
  render: (windowId: string) => Review;
  answer: (input: Record<string, unknown>) => void;
};
type Viewer = { appId: string; windowId: string; signal: AbortSignal; send: (reviews: Review[]) => void };

/** One pending decision, with a fresh form addressed to each authorized owner window.
 * The tool's original review (revision, offered versions, deadline) never changes. */
export function createWorkspaceApprovals() {
  const tickets = new Map<string, Pending>();
  const viewers = new Set<Viewer>();
  function publish(viewer: Viewer) {
    if (viewer.signal.aborted) return;
    // The initiating page already owns the direct action's modal.
    const snapshot = Array.from(tickets.values()).filter(ticket => ticket.appId === viewer.appId &&
      !(ticket.direct && ticket.windowId === viewer.windowId));
    viewer.send(snapshot.map(ticket => ticket.render(viewer.windowId)));
  }
  function refresh(appId?: string) {
    if (appId) for (const viewer of viewers) if (viewer.appId === appId) publish(viewer);
  }
  return {
    pendingCount: () => tickets.size,
    cancelAll() {
      for (const [token, { windowId }] of tickets) {
        try { tickets.get(token)?.answer({ windowId, decision: 'cancel' }); }
        catch { /* The original request already expired and is unwinding. */ }
      }
    },
    set(token: string, ticket: Pending) {
      tickets.set(token, ticket);
      refresh(ticket.appId);
    },
    delete(token: string) {
      const pending = tickets.get(token);
      if (!pending) return false;
      tickets.delete(token);
      refresh(pending.appId);
      return true;
    },
    watch(viewer: Viewer) {
      publish(viewer);
      viewers.add(viewer);
      return () => { viewers.delete(viewer); };
    },
    answer(token: string, input: Record<string, unknown>) {
      const ticket = tickets.get(token);
      if (!ticket || (ticket.windowId !== input.windowId && !Array.from(viewers).some(viewer =>
        !viewer.signal.aborted && viewer.appId === ticket.appId && viewer.windowId === input.windowId))) {
        throw new BadRequest('This approval is not active in this window.');
      }
      // Validate and redeem the underlying one-use ticket synchronously.
      // Invalid answers leave the decision available in all eligible windows.
      ticket.answer(input);
    },
  };
}
