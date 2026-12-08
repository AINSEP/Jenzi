import { useEffect, useState } from 'react';
import { useI18n, type LocalePersistencePort } from '@jini-ai/ui';
import { invoke } from '../../shared/api';
import type { AgentInventory } from '../../shared/contracts';
import { pagePaths, settingsTab, type SettingsTab } from '../../shared/shell-pages';

export const locales = [{ code: 'en', label: 'English' }, { code: 'es', label: 'Español' }];
function read(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function write(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* Settings still apply in this window. */ }
}
const localeKey = 'jenzi-shell-language';
export const initialLocale = () => read(localeKey) === 'es' ? 'es' : 'en';
export const localePersistence: LocalePersistencePort = {
  getStoredLocale: initialLocale,
  setStoredLocale: (locale) => write(localeKey, locale),
};

export function useLanguage() {
  const { locale, setLocale } = useI18n();
  return { locale, select: (code: string) => { if (code === 'en' || code === 'es') setLocale(code); } };
}

/**
 * The open Settings tab lives in the URL (`?tab=`), so a link, the agent or a test can open one.
 * Switching tabs replaces the entry rather than adding history for each click.
 */
export function useSettingsTab({ tab, replaceRoute }: { tab: string | null; replaceRoute: (routePath: string) => void }) {
  const active: SettingsTab = settingsTab(tab) ?? 'language';
  const select = (id: string) => {
    const next = settingsTab(id);
    if (next && next !== active) replaceRoute(`${pagePaths.settings}?tab=${next}`);
  };
  return { active, select };
}

export function useInterfaceSettings() {
  const [hideChatFabWhileOpen, setHide] = useState(() => read('jenzi-hide-open-chat-fab') === 'true');
  const [wrapTabs, setWrap] = useState(() => read('jenzi-wrap-tabs') !== 'false');
  useEffect(() => { document.documentElement.dataset.jenziWrapTabs = String(wrapTabs); }, [wrapTabs]);
  return {
    hideChatFabWhileOpen, wrapTabs,
    toggleHideChatFabWhileOpen() { write('jenzi-hide-open-chat-fab', String(!hideChatFabWhileOpen)); setHide(!hideChatFabWhileOpen); },
    toggleWrapTabs() { write('jenzi-wrap-tabs', String(!wrapTabs)); setWrap(!wrapTabs); },
  };
}

export function useLocalAgents() {
  const [agents, setAgents] = useState<AgentInventory[]>([]);
  const [scan, setScan] = useState(0);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setBusy(true);
    setError('');
    void invoke('agent.inventory', { rescan: scan > 0 }, controller.signal)
      .then(rows => { if (!controller.signal.aborted) setAgents(rows); })
      .catch(() => { if (!controller.signal.aborted) setError('Jenzi could not check the local agent CLIs.'); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [scan]);
  return { agents, busy, error, rescan: () => setScan(scan + 1) };
}
