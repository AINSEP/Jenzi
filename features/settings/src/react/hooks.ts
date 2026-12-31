import { useEffect, useRef, useState } from 'react';
import { prepareLocale } from './i18n';
import { useI18n, type LocalePersistencePort } from '@jini-ai/ui';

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
  const selection = useRef(0);
  async function select(code: string) {
    if (code !== 'en' && code !== 'es') return;
    const request = ++selection.current;
    const ready = await prepareLocale(code);
    if (selection.current === request) setLocale(ready);
  }
  return { locale, select };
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

