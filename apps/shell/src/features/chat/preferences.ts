import { useState } from 'react';
import { CHAT_DISPLAY_KEYS, readChatDisplayPreferences } from '@jini-ai/admin/shell/components/AssistantDock/chat-display-preferences';
import { REPLY_LENGTH_KEY, readAssistantRuntimePreferences } from '@jini-ai/admin/shell/components/AssistantDock/assistant-runtime-preferences';
import { CHAT_AGENT_PLUGINS_KEY, readChatAgentPlugins } from '@jini-ai/admin/shell/components/AssistantDock/chat-agent-plugin-preferences';
import { readLocal, writeLocal } from './hooks';

function readLedger() {
  const keys = [...Object.values(CHAT_DISPLAY_KEYS), REPLY_LENGTH_KEY, CHAT_AGENT_PLUGINS_KEY];
  return { values: new Map(keys.map((key) => [key, readLocal(`jenzi:${key}`, null)])) };
}

export function useDockPreferences() {
  const [display, setDisplay] = useState(() => readChatDisplayPreferences(readLedger()));
  const [runtime, setRuntime] = useState(() => readAssistantRuntimePreferences(readLedger()));
  const [plugins, setPlugins] = useState(() => readChatAgentPlugins(readLedger()));
  const [saveFailed, setSaveFailed] = useState(false);
  return {
    display: { preferences: display, saveFailed, update(patch: Partial<typeof display>) {
      setDisplay({ ...display, ...patch });
      setSaveFailed(Object.entries(patch).map(([key, value]) =>
        writeLocal(`jenzi:${CHAT_DISPLAY_KEYS[key as keyof typeof display]}`, value)).includes(false));
    } },
    runtime: { preferences: runtime, saveFailed, update(patch: Partial<typeof runtime>) {
      setRuntime({ ...runtime, ...patch });
      if (patch.replyLength) setSaveFailed(!writeLocal(`jenzi:${REPLY_LENGTH_KEY}`, patch.replyLength));
    } },
    plugins: { mode: plugins, saveFailed, update(mode: typeof plugins) {
      setPlugins(mode);
      setSaveFailed(!writeLocal(`jenzi:${CHAT_AGENT_PLUGINS_KEY}`, mode));
    } },
  };
}
