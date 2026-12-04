/** Preserves the existing conversation history and pane width on the first read after upgrading. */
export function readChatStorage(key: string): string | null {
  const storage = window.localStorage;
  const current = storage.getItem(key);
  if (current !== null) return current;

  const legacy = storage.getItem(key.replace(/^jenzi\./, 'zana.'));
  if (legacy === null) return null;
  try {
    storage.setItem(key, legacy);
  } catch {
    // A storage quota can prevent the copy even though the old value is still readable.
  }
  return legacy;
}
