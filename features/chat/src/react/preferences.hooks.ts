import { type ChatInvoke } from '../contract.ts';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CHAT_DISPLAY_KEYS, CHAT_DISPLAY_NAMESPACE, readChatDisplayPreferences } from '@jini-ai/admin/shell/components/AssistantDock/chat-display-preferences';
import { DEFAULT_ASSISTANT_RUNTIME_PREFERENCES, PREFER_SUBAGENTS_KEY, REPLY_LENGTH_KEY, readAssistantRuntimePreferences } from '@jini-ai/admin/shell/components/AssistantDock/assistant-runtime-preferences';
import { CHAT_AGENT_PLUGINS_KEY, readChatAgentPlugins } from '@jini-ai/admin/shell/components/AssistantDock/chat-agent-plugin-preferences';
import { subscribeExecutionConfigRefresh } from '@jini-ai/admin/shell/components/AssistantDock/hooks/execution-config-refresh';
import { publishSettingsRefresh, subscribeToSettingsRefresh } from '@jini-ai/admin/shell/lib/settings-refresh-bus';
import { startVisibleInterval } from '@jini-ai/ui/visible-interval';

export function readLocal<T>({ key, fallback }: { key: string; fallback: T }): T {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback; }
  catch { return fallback; }
}

export function writeLocal({ key, value }: { key: string; value: unknown }) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; }
  catch { return false; }
}

function readLedger() {
  const keys = [...Object.values(CHAT_DISPLAY_KEYS), REPLY_LENGTH_KEY, CHAT_AGENT_PLUGINS_KEY];
  return { values: new Map(keys.map((key) => [key, readLocal({ key: `jenzi:${key}`, fallback: null })])) };
}

const legacyMultiAgentKey = `jenzi:${PREFER_SUBAGENTS_KEY}`;

function clearLegacyMultiAgentPreference() {
  try { localStorage.removeItem(legacyMultiAgentKey); }
  catch { /* The server's conditional import still prevents an overwrite. */ }
}

function useMultiAgentPreference(invoke: ChatInvoke, open: boolean) {
  const [value, setValue] = useState(DEFAULT_ASSISTANT_RUNTIME_PREFERENCES.preferSubagents);
  const [draft, setDraft] = useState<boolean>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const write = useRef<Promise<void> | null>(null);
  const revision = useRef(0);
  const reread = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    const lifetime = new AbortController();
    let reading = false;
    async function refresh() {
      if (reading || write.current) return;
      reading = true;
      const at = revision.current;
      const legacy = readLocal<unknown>({ key: legacyMultiAgentKey, fallback: null });
      try {
        const result = await invoke('chat.multi_agent_preference',
          typeof legacy === 'boolean' ? { value: legacy, migrate: true } : {}, lifetime.signal);
        if (lifetime.signal.aborted || at !== revision.current) return;
        if (typeof legacy === 'boolean') clearLegacyMultiAgentPreference();
        setValue(result.value);
        setLoadFailed(false);
      } catch {
        if (!lifetime.signal.aborted && at === revision.current) setLoadFailed(true);
      } finally { reading = false; }
    }
    const unsubscribe = subscribeExecutionConfigRefresh({ revalidate: refresh, deps: {
      window, document, subscribeToSettingsRefresh, EXECUTION_NAMESPACE: CHAT_DISPLAY_NAMESPACE,
    } });
    reread.current = refresh;
    void refresh();
    return () => { lifetime.abort(); unsubscribe(); };
  }, [invoke]);

  // Another client can change this without telling the window, so look again while the chat is in view.
  // A closed chat shows nothing, and reads once more when it opens.
  useEffect(() => {
    if (!open) return;
    void reread.current();
    return startVisibleInterval({ tick: () => reread.current(), periodMs: 5_000 });
  }, [open]);

  function update(next: boolean) {
    // Serialize user edits and invalidate any read that started before the edit.
    revision.current += 1;
    setDraft(next);
    const pending = (write.current ?? Promise.resolve()).then(async () => {
      try {
        const result = await invoke('chat.multi_agent_preference', { value: next });
        clearLegacyMultiAgentPreference();
        setValue(result.value);
        setLoadFailed(false);
        setSaveFailed(false);
        publishSettingsRefresh([CHAT_DISPLAY_NAMESPACE]);
      } catch {
        if (write.current !== pending) return;
        setSaveFailed(true);
        setDraft(undefined);
        // A different window may have saved since our last read.
        const committed = await invoke('chat.multi_agent_preference', {}).catch(() => undefined);
        if (committed) setValue(committed.value);
      }
    }).finally(() => {
      if (write.current !== pending) return;
      write.current = null;
      setDraft(undefined);
    });
    write.current = pending;
  }

  return { value: draft ?? value, saveFailed: loadFailed || saveFailed, update };
}

export function useDockPreferences(invoke: ChatInvoke, open: boolean) {
  const [display, setDisplay] = useState(() => readChatDisplayPreferences(readLedger()));
  const [runtime, setRuntime] = useState(() => readAssistantRuntimePreferences(readLedger()));
  const [plugins, setPlugins] = useState(() => readChatAgentPlugins(readLedger()));
  const [saveFailed, setSaveFailed] = useState(false);
  const multiAgent = useMultiAgentPreference(invoke, open);
  return {
    display: { preferences: display, saveFailed, update(patch: Partial<typeof display>) {
      setDisplay({ ...display, ...patch });
      setSaveFailed(Object.entries(patch).map(([key, value]) =>
        writeLocal({ key: `jenzi:${CHAT_DISPLAY_KEYS[key as keyof typeof display]}`, value })).includes(false));
    } },
    multipleAgents: {
      on: multiAgent.value,
      error: multiAgent.saveFailed ? "Jenzi couldn't save or load your multiple agents preference." : null,
      onChange: ({ on }: { on: boolean }) => multiAgent.update(on),
    },
    runtime: {
      preferences: { ...runtime, preferSubagents: multiAgent.value },
      saveFailed,
      update({ replyLength }: Partial<typeof runtime>) {
        const patch = replyLength ? { replyLength } : {};
        setRuntime(previous => ({ ...previous, ...patch }));
        setSaveFailed(!!patch.replyLength && !writeLocal({ key: 'jenzi:' + REPLY_LENGTH_KEY, value: patch.replyLength }));
      },
    },
    plugins: { mode: plugins, saveFailed, update(mode: typeof plugins) {
      setPlugins(mode);
      setSaveFailed(!writeLocal({ key: `jenzi:${CHAT_AGENT_PLUGINS_KEY}`, value: mode }));
    } },
  };
}

/** Jini 0.7.5 couples the editor trigger's displayed text and native tooltip. */
export function useFullDockTitleTooltip(fullTitle: string) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const label = () => node.querySelector('button')?.setAttribute('title', fullTitle);
    label();
    const observer = new MutationObserver(label);
    observer.observe(node, { childList: true });
    return () => observer.disconnect();
  }, [fullTitle]);
  return ref;
}
