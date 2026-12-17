import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ApprovalCardProps } from '@jini-ai/chat/react';
import type { ChatOperations, WindowEvent } from '../contract.ts';
import type { ChatDockPorts, ConfirmationTransport } from './ports';

type Event = Extract<WindowEvent, { type: 'confirmation' }>;
type Offer = Event & { html: string; replyId: string };
type Answer = ChatOperations['workspace.confirmation_answer']['input'];

// Don't leave a decision disabled for the entire 90-second review if the
// request queues behind another connection. A retry still needs a live ticket.
function submit(transport: ConfirmationTransport, input: Answer, signal?: AbortSignal) {
  const deadline = AbortSignal.timeout(6000);
  return transport.invoke('workspace.confirmation_answer', input,
    signal ? AbortSignal.any([signal, deadline]) : deadline).catch(error => {
    if (deadline.aborted) throw new Error('Answer not confirmed. If this review is still open, try again.');
    throw error;
  });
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
  close: (token: string) => void): ApprovalCardProps | undefined {
  // The radio renderer has plain facts only. Use Jini's full document in the
  // same reply for checklists, structured changes and collapsed disclosures.
  if (packageChoice || !card || card.detailDisclosure) return;
  const facts: { label: string; value: string }[] = [];
  for (const detail of card.details ?? []) {
    if (typeof detail.value !== 'string' || detail.format || detail.description || detail.labels || 'previous' in detail) return;
    facts.push({ label: detail.label, value: detail.value });
  }
  const windowId = transport.shellWindowId();
  return {
    card: { kind: 'choice', id: token, target: card.title, summary: card.description, facts,
      requestedSchema: { type: 'object', required: ['decision'], properties: {
        decision: { type: 'string', title: 'Decision', oneOf: [
          // Jini marks the first choice as recommended. Never recommend granting a permission.
          { const: 'deny', title: 'Deny' }, { const: 'approve', title: 'Allow once' },
        ] },
      } } },
    async onAnswer({ cardId, answer }) {
      if (cardId !== token || answer.kind !== 'choice' || (answer.value !== 'approve' && answer.value !== 'deny')) return false;
      await submit(transport, { token, windowId, decision: answer.value });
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
  const onConfirmation = useCallback((event: Event) => {
    const { html, token, replyId } = event;
    if (!html) return close(token);
    if (!replyId) return;
    setLocal(current => current.some(item => item.token === token) ? current : [...current, { ...event, html, replyId }]);
  }, [close]);
  const offers = useMemo(() => [...new Map([...shared, ...local].map(row => [row.token, row])).values()], [local, shared]);
  const attached = useVisibleReplies(offers, open);
  return useMemo(() => {
    const cards: Record<string, ApprovalCardProps[]> = {};
    const documents: Offer[] = [];
    const pending: { offer: Offer; choice?: ApprovalCardProps }[] = [];
    const active = new Set<string>();
    for (const offer of offers) {
      if (active.has(offer.replyId)) continue;
      active.add(offer.replyId);
      const choice = inlineChoice(offer, transport, close);
      if (!open || !attached.includes(offer.replyId)) pending.push({ offer, choice });
      else if (choice) cards[offer.replyId] = [choice];
      else documents.push(offer);
    }
    return { onConfirmation, cards, documents, pending, close };
  }, [offers, transport, onConfirmation, close, open, attached]);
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
      } else if (method === 'tools/call' && ready) {
        const input = formAnswer(params, token, windowId, packageChoice);
        if (input) answer(input, id);
      }
    }
    window.addEventListener('message', receive);
    element?.showModal();
    return () => { controller.abort(); window.removeEventListener('message', receive); element?.close(); };
  }, [token, transport, packageChoice]);
  return { dialog, frame, cancel, height, error };
}
