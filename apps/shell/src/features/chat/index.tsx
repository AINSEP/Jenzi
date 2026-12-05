import { ChatSurfacesProvider, JiniChatProvider, type ChatSurfaces } from '@jini-ai/chat/react';
import { buildA2uiCatalogFromRegistry } from '@jini-ai/ui/a2ui';
import { RemixIcon } from '@jini-ai/ui';
import { ChatPane } from '@jini-ai/chat/react/chat-pane';
import type { useAgentChat } from './hooks';

export { useAgentChat } from './hooks';

const surfaces = {
  mcpUi: { Host: () => null },
  interactiveUi: { defaultRegistry: { list: () => [], resolveById: () => null } },
  a2ui: { catalogFromRegistry: buildA2uiCatalogFromRegistry },
  page: { getModelContext: () => undefined },
} satisfies ChatSurfaces;

export function AgentChat({ useChatHook, workspace = false }: {
  useChatHook: () => ReturnType<typeof useAgentChat>; workspace?: boolean;
}) {
  const { transport, agents, selection, onSelectionChange, scanning, inventoryError, rescan, initialMessages, onMessagesChange } = useChatHook();
  return (
    <section className={`admin-chat-dock ${workspace ? 'workspace-chat' : 'chat-page'}`}
      aria-label={workspace ? 'Workspace chat' : 'Agent chat'}>
      {inventoryError && <p className="page-error" role="alert">{inventoryError}</p>}
      <ChatSurfacesProvider surfaces={surfaces}><JiniChatProvider transport={transport}>
        <ChatPane transport={transport} selection={selection} onSelectionChange={onSelectionChange} agents={agents} daemonOnline
          initialMessages={initialMessages} onMessagesChange={onMessagesChange}
          scanningAgents={scanning} onRescanAgents={rescan} workingDirectoryControlPlacement="none"
          runContext={({ selection }) => ({ model: selection.model, reasoning: selection.reasoning })}
          title={workspace ? 'Workspace agent' : 'Agent chat'}
          placeholder={workspace ? 'Describe a React app…' : 'Message Jenzi…'}
          emptyState={<div className="chat-welcome">
            <span className="app-icon primary-icon"><RemixIcon name={workspace ? 'code-s-slash-line' : 'chat-3-line'} size={21} /></span>
            <h2>{workspace ? 'What do you want to build?' : 'How can I help?'}</h2>
            <p>{workspace ? 'Describe your app to generate its files and see a live preview.' : 'Ask a question or talk through your next app.'}</p>
          </div>}
        />
      </JiniChatProvider></ChatSurfacesProvider>
    </section>
  );
}
