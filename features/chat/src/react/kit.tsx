import { type KitConversationListProps } from '@jini-ai/admin/react/kit';
import { ConversationList, defaultConversationListHooks } from '@jini-ai/chat/react';
import { createElement } from 'react';

function hasListHooks(hooks: KitConversationListProps['hooks']): hooks is typeof defaultConversationListHooks {
  return !!hooks && typeof hooks === 'object' && 'useT' in hooks && typeof hooks.useT === 'function'
    && 'useConversationListView' in hooks && typeof hooks.useConversationListView === 'function';
}

// The admin kit deliberately keeps these hooks opaque. Forward the complete Chat pair by identity.
export function DockConversationList({ hooks, ...props }: KitConversationListProps) {
  return createElement(ConversationList, { ...props, hooks: hasListHooks(hooks) ? hooks : defaultConversationListHooks });
}
