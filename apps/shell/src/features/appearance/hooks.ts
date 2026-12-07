import { useState, useSyncExternalStore, type ChangeEvent } from 'react';
import { invoke } from '../../shared/api';
import type { AppearanceSettings, AppearanceState } from '../../shared/appearance';
import { maxThemeCssBytes, validateThemeCss } from '../../shared/appearance';
import { exportThemeCss, getAppearance, setAppearance, subscribeAppearance } from './runtime';

/** The live look, shared by the shell and the Appearance page. */
export const useAppearanceState = () => useSyncExternalStore(subscribeAppearance, getAppearance);
/** Color mode for AdminShell's colorScheme. */
export const useColorMode = () => useAppearanceState().mode;

const message = (error: unknown) => error instanceof Error ? error.message : 'Jenzi could not change the look.';
// A save belongs to the window, not to the Appearance route that started it.
let accentTimer: ReturnType<typeof setTimeout> | undefined;

export function useAppearance() {
  const look = useAppearanceState();
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [css, setCss] = useState('');
  const [importError, setImportError] = useState('');
  const [busy, setBusy] = useState(false);

  async function persist(patch: Partial<AppearanceSettings>) {
    try {
      setAppearance(await invoke('appearance.set', patch));
      setError('');
    } catch (failure) {
      setError(message(failure));
      try { setAppearance(await invoke('appearance.get', {})); } catch { /* Keep what is shown. */ }
    }
  }
  /** Apply at once so the change is live, then save it for this install. */
  function change(patch: Partial<AppearanceSettings>) {
    if (patch.accent !== undefined) clearTimeout(accentTimer);
    setAppearance({ ...getAppearance(), ...patch }, { cache: false });
    void persist(patch);
  }
  function changeAccent(accent: string) {
    // A colour picker reports every drag step: paint each one, save only where it settles.
    setAppearance({ ...getAppearance(), accent }, { cache: false });
    clearTimeout(accentTimer);
    accentTimer = setTimeout(() => void persist({ accent }), 250);
  }

  async function run(action: () => Promise<AppearanceState>, onDone?: () => void) {
    if (busy) return;
    setBusy(true);
    try {
      setAppearance(await action());
      setImportError('');
      onDone?.();
    } catch (failure) {
      setImportError(message(failure));
    } finally {
      setBusy(false);
    }
  }
  function importTheme() {
    const checked = validateThemeCss(css);
    if (!checked.ok) {
      setImportError(checked.error);
      return;
    }
    void run(() => invoke('appearance.import', { name: name.trim() || undefined, css }), () => { setCss(''); setName(''); });
  }
  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    if (file.size > maxThemeCssBytes) {
      setImportError('Theme CSS can be up to 32 KB.');
      return;
    }
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
    } catch {
      setImportError('Theme CSS must be a valid UTF-8 file.');
      return;
    }
    setCss(text);
    if (!name.trim()) setName(file.name.replace(/\.css$/i, '').replace(/^theme$/i, ''));
    setImportError('');
  }
  function duplicate() {
    const active = look.themes.find(theme => theme.id === look.theme);
    setCss(exportThemeCss(look));
    setName((active?.name ?? 'Theme') + ' copy');
    setImportError('');
  }
  function exportTheme() {
    const url = URL.createObjectURL(new Blob([exportThemeCss(look)], { type: 'text/css' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'theme.css';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const remove = (id: string) => run(() => invoke('appearance.remove', { id }));

  return {
    look, error, busy, change, changeAccent,
    importer: { name, setName, css, setCss, error: importError, importTheme, upload, duplicate, exportTheme, remove },
  };
}
