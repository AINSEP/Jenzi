// jini-first: glue — bind Jenzi's owner settings and dock visibility to the packaged chat controls.
import { useLayoutEffect, useRef } from 'react';
import { publishSettingsRefresh, subscribeToSettingsRefresh } from '@jini-ai/admin/shell/lib/settings-refresh-bus';
import { useSettingsSlice } from '@jini-ai/ui/panel-kit';
import { agentPermissions, type ChatBehavior, type ChatInvoke } from '../../contract.ts';

export function useChatBehavior(invoke: ChatInvoke) {
  const settings = useSettingsSlice<ChatBehavior | null>({
    defaultValue: null,
    load: () => invoke('chat.behavior.get', {}),
    async save({ next, previous }) {
      if (!next) return [];
      const keys = (Object.keys(next) as (keyof ChatBehavior)[]).filter(key => next[key] !== previous?.[key]);
      for (const key of keys) await invoke('chat.behavior.set', { key, value: next[key] });
      return keys;
    },
    namespaces: ['core.chat'],
    refreshPort: {
      publish: ({ namespaces }) => publishSettingsRefresh(namespaces),
      subscribe: ({ listener }) => subscribeToSettingsRefresh(listener),
    },
  });
  const port = (key: keyof ChatBehavior) => ({
    on: settings.value?.[key] === true,
    busy: settings.saveState.status === 'saving' || settings.value === null,
    error: settings.saveState.status === 'error' ? settings.saveState.message : settings.loadError,
    onChange({ on }: { on: boolean }) {
      if (settings.value) settings.onChange({ ...settings.value, [key]: on });
    },
  });
  const permissions = {
    value: settings.value ? agentPermissions(settings.value) : undefined,
    busy: settings.saveState.status === 'saving' || settings.value === null,
    error: settings.saveState.status === 'error' ? settings.saveState.message : settings.loadError,
    /** One switch, or every switch when the master switch sends no key. */
    onChange({ key, enabled }: { key?: string; enabled: boolean }) {
      if (!settings.value) return;
      const keys = key ? [key] : Object.keys(agentPermissions(settings.value));
      settings.onChange({ ...settings.value, ...Object.fromEntries(keys.map(name => [name, enabled])) });
    },
  };
  return { alwaysOn: port('alwaysOn'), historyCompaction: port('historyCompaction'), stopOnExit: port('stopOnExit'),
    allowDeleteWithoutApproval: port('allowDeleteWithoutApproval'), permissions };
}

export function useStopChatOnExit({ open, on, composerHandle }: {
  open: boolean; on: boolean; composerHandle: { current: ({ stopRun?: () => void }) | null };
}) {
  const wasOpen = useRef(open);
  useLayoutEffect(() => {
    const closed = wasOpen.current && !open;
    wasOpen.current = open;
    // Navigation can unmount the dock while its durable reply keeps running.
    if (closed && on) composerHandle.current?.stopRun?.();
  }, [open, on, composerHandle]);
}
