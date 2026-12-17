import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ApprovalCardProps } from '@jini-ai/chat/react';
import type { ChatOperations, WindowEvent } from '../contract.ts';
import type { ChatDockPorts, ConfirmationTransport } from './ports';

type Event = Extract<WindowEvent, { type: 'confirmation' }>;
type Offer = Event & { html: string; replyId: string };
type Answer = ChatOperations['workspace.confirmation_answer']['input'];

// Don't leave a decision disabled for the entire 90-second review if the
// request queues behind another connection. A retry still needs a live ticket.
async function submit(transport: ConfirmationTransport, input: Answer, signal?: AbortSignal) {
  const deadline = AbortSignal.timeout(6000);
  const gate = signal ? AbortSignal.any([signal, deadline]) : deadline;
  gate.throwIfAborted();
  // A browser or launcher can queue the POST before its fetch observes abort.
  // Release the UI independently. Never automatically resubmit a decision.
  let stop: () => void;
  const aborted = new Promise<never>((_, reject) => {
    stop = () => reject(deadline.aborted
      ? new Error('Answer not confirmed. If this review is still open, try again.') : gate.reason);
    gate.addEventListener('abort', stop, { once: true });
  });
  return Promise.race([transport.invoke('workspace.confirmation_answer', input, gate), aborted])
    .finally(() => gate.removeEventListener('abort', stop));
}

/** The streaming transcript can replace or split the owning reply while the card is open. */
export function useInlineConfirmationTarget(replyId: string) {
  const marker = useRef<HTMLSpanElement>(null);
  const [target, setTarget] = useState<Element | null>(null);
  useLayoutEffect(() => {
    const pane = marker.current?.parentElement;
    if (!pane) return;
    const selector = '[data-agent-element="chat-transcript"] [data-message-id="' + CSS.escape(replyId) + '"]';
    const update = () => {
      const rows = pane.querySelectorAll(selector);
      setTarget(rows.item(rows.length - 1));
    };
    const changes = new MutationObserver(update);
    changes.observe(pane, { childList: true, subtree: true });
    update();
    return () => changes.disconnect();
  }, [replyId]);
  return { marker, target };
}

function inlineChoice({ token, card, packageChoice }: Offer, transport: ConfirmationTransport,
  close: (token: string) => void, attempt: number, retry: () => void): ApprovalCardProps | undefined {
  // The radio renderer has plain facts only. Use Jini's full document in the
  // same reply for checklists, structured changes and collapsed disclosures.
  if (packageChoice || !card || card.detailDisclosure) return;
  const facts: { label: string; value: string }[] = [];
  for (const detail of card.details ?? []) {
    if (typeof detail.value !== 'string' || detail.format || detail.description || detail.labels || 'previous' in detail) return;
    facts.push({ label: detail.label, value: detail.value });
  }
  const windowId = transport.shellWindowId();
  // Jini's one-shot radio control stays locked even after a failed POST.
  // Remount just that control. The server still receives the original ticket.
  const id = attempt ? token + '-' + attempt : token;
  const summary = attempt ? 'Answer not confirmed. Choose again to retry. ' + (card.description ?? '') : card.description;
  return {
    card: { kind: 'choice', id, target: card.title, summary, facts,
      requestedSchema: { type: 'object', required: ['decision'], properties: {
        decision: { type: 'string', title: 'Decision', oneOf: [
          // Jini marks the first choice as recommended. Never recommend granting a permission.
          { const: 'deny', title: 'Deny' }, { const: 'approve', title: 'Allow once' },
        ] },
      } } },
    async onAnswer({ cardId, answer }) {
      if (cardId !== id || answer.kind !== 'choice' || (answer.value !== 'approve' && answer.value !== 'deny')) return false;
      try { await submit(transport, { token, windowId, decision: answer.value }); }
      catch { retry(); return false; }
      close(token);
      return true;
    },
  };
}

// A sibling can have the dock closed, another thread selected, or no chat at all.
// Move the same review out of the transcript when the owning row isn't mounted.
function useVisibleReplies(offers: Offer[], open: boolean) {
  const [attached, setAttached] = useState<string[]>([]);
  useLayoutEffect(() => {
    if (!offers.length || !open) return;
    const update = () => {
      const ids = offers.map(item => item.replyId).filter(id => document.querySelector(
        '[data-agent-element="chat-transcript"] [data-message-id="' + CSS.escape(id) + '"]'));
      setAttached(last => ids.length === last.length && ids.every((id, i) => last[i] === id) ? last : ids);
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [offers, open]);
  return attached;
}

/** Merge the initiating stream with app snapshots. Neither lives in chat history. */
export function useConfirmationOffer(transport: ChatDockPorts, appId: string | undefined, open: boolean) {
  const [local, setLocal] = useState<Offer[]>([]);
  const [shared, setShared] = useState<Offer[]>([]);
  const [attempts, setAttempts] = useState<Record<string, number>>({});
  const close = useCallback((token: string) => {
    setLocal(rows => rows.filter(item => item.token !== token));
    setShared(rows => rows.filter(item => item.token !== token));
  }, []);
  useLayoutEffect(() => {
    if (!appId) return;
    const stop = transport.watchApprovals(appId, snapshot => {
      // Direct app actions have no chat row. The ticket keys their standalone form.
      setShared(snapshot.flatMap(item => item.html
        ? [{ ...item, html: item.html, replyId: item.replyId ?? item.token }] : []));
    });
    const clear = () => { setShared([]); setLocal([]); };
    window.addEventListener('pagehide', clear);
    return () => { stop(); window.removeEventListener('pagehide', clear); };
  }, [transport, appId]);
  const onConfirmation = useCallback((event: Event, detached = false) => {
    const { html, token, replyId } = event;
    // A follower disconnect is not a server revocation. A shared review must
    // survive a chat switch, even if this window never follows the run again.
    if (detached) return setLocal(rows => rows.filter(item => item.token !== token));
    if (!html) return close(token);
    if (!replyId) return;
    setLocal(current => current.some(item => item.token === token) ? current : [...current, { ...event, html, replyId }]);
  }, [close]);
  const offers = useMemo(() => [...new Map([...shared, ...local].map(row => [row.token, row])).values()], [local, shared]);
  useLayoutEffect(() => {
    const live = Object.entries(attempts).filter(([token]) => offers.some(row => row.token === token));
    if (live.length !== Object.keys(attempts).length) setAttempts(Object.fromEntries(live));
  }, [attempts, offers]);
  const attached = useVisibleReplies(offers, open);
  return useMemo(() => {
    const cards: Record<string, ApprovalCardProps[]> = Object.create(null);
    const documents: Offer[] = [];
    const pending: { offer: Offer; choice?: ApprovalCardProps }[] = [];
    for (const offer of offers) {
      const { token } = offer;
      const choice = inlineChoice(offer, transport, close, attempts[token] ?? 0, () =>
        setAttempts(current => ({ ...current, [token]: (current[token] ?? 0) + 1 })));
      if (!open || !attached.includes(offer.replyId)) pending.push({ offer, choice });
      else if (choice) (cards[offer.replyId] ??= []).push(choice);
      else documents.push(offer);
    }
    return { onConfirmation, cards, documents, pending, close };
  }, [offers, transport, onConfirmation, close, open, attached, attempts]);
}

function formAnswer(params: { name?: string; arguments?: Record<string, unknown> } | undefined,
  token: string, windowId: string, packageChoice: boolean): Answer | undefined {
  const args = params?.arguments;
  if (params?.name !== 'workspace.confirmation_answer' || args?.token !== token || args.windowId !== windowId) return;
  const decision = packageChoice ? args.__choiceAction : args.decision;
  if (decision !== 'approve' && decision !== 'deny') return;
  if (!packageChoice || decision === 'deny') return { token, windowId, decision };
  const { selections, customAnswer } = args;
  if (!Array.isArray(selections) || !selections.every(value => typeof value === 'string') ||
    (customAnswer !== undefined && typeof customAnswer !== 'string')) return;
  return { token, windowId, decision, selections, customAnswer };
}

export function useToolConfirmation({ token, onClose, transport, packageChoice = false }: {
  token: string; onClose: () => void; transport: ConfirmationTransport; packageChoice?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const cancel = useRef(() => {});
  const closed = useRef(onClose);
  closed.current = onClose;
  const [height, setHeight] = useState(300);
  const [error, setError] = useState('');

  useLayoutEffect(() => {
    const element = dialog.current;
    const controller = new AbortController();
    const windowId = transport.shellWindowId();
    let ready = false;
    let busy = false;
    function answer(input: Answer, id?: unknown) {
      if (busy) return;
      busy = true;
      void submit(transport, input, controller.signal)
        .then(() => closed.current()).catch((failure: Error) => {
          if (controller.signal.aborted) return;
          setError(failure.message);
          busy = false;
          // A rejected selection leaves the ticket live. Unlock the Jini form for correction.
          if (id !== undefined) frame.current?.contentWindow?.postMessage({
            jsonrpc: '2.0', id, error: { code: -32602, message: failure.message },
          }, '*');
        });
    }
    cancel.current = () => answer({ token, windowId, decision: 'cancel' });
    function receive(event: MessageEvent) {
      const sender = frame.current?.contentWindow;
      if (!sender || event.source !== sender || event.origin !== 'null' || event.data?.jsonrpc !== '2.0') return;
      const { method, params, id } = event.data;
      if (method === 'ui/initialize') {
        sender.postMessage({ jsonrpc: '2.0', id, result: {
          protocolVersion: params?.protocolVersion, hostCapabilities: {}, hostInfo: { name: 'Jenzi', version: '1' },
        } }, '*');
      } else if (method === 'ui/notifications/initialized') ready = true;
      else if (method === 'ui/notifications/size-changed' && ready && Number.isSafeInteger(params?.height) && params.height > 0) {
        setHeight(params.height);
      } else if (method === 'tools/call' && id !== undefined) {
        const input = ready && formAnswer(params, token, windowId, packageChoice);
        if (input && !busy) answer(input, id);
        else sender.postMessage({ jsonrpc: '2.0', id, error: {
          code: -32602, message: 'This review could not take that answer. Check the options and try again.',
        } }, '*');
      }
    }
    window.addEventListener('message', receive);
    element?.showModal();
    return () => { controller.abort(); window.removeEventListener('message', receive); element?.close(); };
  }, [token, transport, packageChoice]);
  return { dialog, frame, cancel, height, error };
}
