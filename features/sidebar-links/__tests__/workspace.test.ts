import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import { hookView } from '../../../development/testing/hook-view';
import { useJenziSidebarCustomization } from '../src/react/hooks';
import type { SidebarPreferencesPort } from '@jini-ai/admin/react/sidebar-customization';

vi.mock('@jini-ai/ui', () => ({ useT: () => (key: string) => key }));
vi.mock('@jini-ai/admin/react/sidebar-customization', () => ({
  createSidebarCustomization: ({ port }: { port: SidebarPreferencesPort }) => port,
}));

test('a failed migration preserves hidden links and accepts the other window’s committed layout', async () => {
  const legacy = JSON.stringify(['trash']);
  const getItem = (key: string) => key === 'jenzi-sidebar-hidden' ? legacy : null;
  const setItem = vi.fn();
  vi.stubGlobal('localStorage', { getItem, setItem });
  const save = vi.fn().mockRejectedValue(new Error('Busy'));
  const read = vi.fn().mockResolvedValue(null);
  const page = hookView(() => useJenziSidebarCustomization(undefined), Probe => {
    window.jenziSidebarPreferences = { save, read };
    return createElement(Probe);
  }, createRoot, flushSync);
  const port = page.read() as unknown as SidebarPreferencesPort;
  await expect(port.load()).rejects.toThrow('Busy');
  expect(save).toHaveBeenCalledWith(0, expect.objectContaining({ hiddenItemIds: ['trash'] }));
  expect(setItem).not.toHaveBeenCalled();
  const prefs = { hiddenItemIds: ['settings'], order: { version: 1, groups: [] } };
  read.mockResolvedValueOnce(null).mockResolvedValueOnce({ revision: 3, prefs });
  expect(await port.load()).toEqual(prefs);
  save.mockResolvedValueOnce({ revision: 4 });
  await port.save(prefs as never);
  expect(save).toHaveBeenLastCalledWith(3, prefs);
});
