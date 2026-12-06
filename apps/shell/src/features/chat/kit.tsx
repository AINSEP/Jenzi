import { AdminKitProvider, type AdminKit, type KitConversationListProps } from '@jini-ai/admin/react/kit';
import { ChatSettingsSegmented, ConversationList, defaultConversationListHooks, useFabPosition, useT } from '@jini-ai/chat/react';
import { Icon, RemixIcon } from '@jini-ai/ui';
import { InfoTip, infoTipBubbleStyle, useInfoTip } from '@jini-ai/ui/admin-widgets';
import { useFocusTrap, useSerialWrites, useSettlementGeneration } from '@jini-ai/ui/panel-kit';
import { Button, Dialog, IconButton, useConfirmController } from '@jini-ai/ui-kit/react';
import { useNativeDialog } from '@jini-ai/ui-kit/react/native';
import type { ReactNode } from 'react';

const dockKit = {
  components: { Button, Dialog, Icon, IconButton, InfoTip, RemixIcon },
  hooks: { useInfoTip, useConfirmController, useNativeDialog, useFocusTrap, useSerialWrites, useSettlementGeneration },
  chat: {
    ChatSettingsSegmented, useFabPosition, useT,
    ConversationList: ({ hooks: _hooks, ...props }: KitConversationListProps) =>
      <ConversationList {...props} hooks={defaultConversationListHooks} />,
  },
  values: { infoTipBubbleStyle },
} satisfies { [Key in keyof AdminKit]?: Partial<AdminKit[Key]> };

/** Bind the Jini kit slots used by this dock. Other admin screens use their own providers. */
export function DockKit({ children }: { children: ReactNode }) {
  return <AdminKitProvider kit={dockKit as unknown as AdminKit}>{children}</AdminKitProvider>;
}
