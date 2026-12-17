import { useInlineConfirmationTarget, useToolConfirmation } from './approval-hooks';
import type { ChatDockPorts, ConfirmationTransport } from './ports';
import './agy-approval.css';

type ReviewProps = { token: string; html: string; onClose: () => void; transport: ConfirmationTransport; packageChoice?: boolean };

/** Display the same server-rendered Jini card as Expo. Only this iframe can
 * answer its exact one-shot request. The preview iframe never sees the token. */
export function ToolConfirmationCard({ inline, ...props }: ReviewProps & { inline?: boolean }) {
  const { dialog, frame, cancel, height, error } = useToolConfirmation(props);
  const contents = <>
    {error && <p role="alert">{error}</p>}
    <iframe ref={frame} title="Confirm action" sandbox="allow-scripts" srcDoc={props.html} style={{ height }} />
  </>;
  if (inline) return <div className="jenzi-tool-confirmation" role="group" aria-label="Confirm action">{contents}</div>;
  // Settings and store publishing can also open these cards outside a chat.
  return <dialog ref={dialog} className="jenzi-tool-confirmation" aria-label="Confirm action" onCancel={event => {
    event.preventDefault();
    cancel.current();
  }}>{contents}</dialog>;
}

/** Jini's message action slot disappears during streaming. Mount live MCP-UI
 * documents under this pane's owning reply without saving them in its history. */
export function InlineConfirmation({ replyId, ...props }: ReviewProps & { replyId: string; transport: ChatDockPorts }) {
  const { marker, target } = useInlineConfirmationTarget(replyId);
  return <><span hidden ref={marker} />{target && props.transport.createPortal(<ToolConfirmationCard {...props} inline />, target)}</>;
}
