import { AdminKitProvider, type AdminKit, type KitConversationListProps } from '@jini-ai/admin/react/kit';
import { ChatSettingsSegmented, ConversationList, defaultConversationListHooks, useFabPosition, useT } from '@jini-ai/chat/react';
import { Icon, RemixIcon } from '@jini-ai/ui';
import { InfoTip, infoTipBubbleStyle, useInfoTip } from '@jini-ai/ui/admin-widgets';
import { useFocusTrap, useSerialWrites, useSettlementGeneration } from '@jini-ai/ui/panel-kit';
import { Button, Dialog, IconButton, useConfirmController } from '@jini-ai/ui-kit/react';
import { useNativeDialog } from '@jini-ai/ui-kit/react/native';
import { createElement, type ReactNode } from 'react';

function hasListHooks(hooks: KitConversationListProps['hooks']): hooks is typeof defaultConversationListHooks {
  return !!hooks && typeof hooks === 'object' && 'useT' in hooks && typeof hooks.useT === 'function'
    && 'useConversationListView' in hooks && typeof hooks.useConversationListView === 'function';
}

// The admin kit deliberately keeps these hooks opaque. Forward the complete Chat pair by identity.
export function DockConversationList({ hooks, ...props }: KitConversationListProps) {
  return createElement(ConversationList, { ...props, hooks: hasListHooks(hooks) ? hooks : defaultConversationListHooks });
}

const dockKit = {
  components: { Button, Dialog, Icon, IconButton, InfoTip, RemixIcon },
  hooks: { useInfoTip, useConfirmController, useNativeDialog, useFocusTrap, useSerialWrites, useSettlementGeneration },
  chat: {
    ChatSettingsSegmented, useFabPosition, useT,
    ConversationList: DockConversationList,
  },
  values: { infoTipBubbleStyle },
} satisfies { [Key in keyof AdminKit]?: Partial<AdminKit[Key]> };

/** Bind the Jini kit slots used by this dock. Other admin screens use their own providers. */
export function DockKit({ children }: { children: ReactNode }) {
  return <AdminKitProvider kit={dockKit as unknown as AdminKit}>{children}</AdminKitProvider>;
}
