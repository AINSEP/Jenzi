import { expect, test, vi } from 'vitest';
import { createPluginsController } from '../src/react/hooks';

const plugin = { id: 'notes', name: 'Notes', version: '1.0.0', enabled: true };

function store() {
  let rows = [plugin];
  return {
    install: vi.fn(),
    list: vi.fn(async () => rows),
    setEnabled: vi.fn(async (id: string, enabled: boolean) => {
      rows = rows.map(row => row.id === id ? { ...row, enabled } : row);
    }),
    remove: vi.fn(async (id: string) => { rows = rows.filter(row => row.id !== id); }),
  };
}

test('a delayed reload cannot put a removed plugin back on the page', async () => {
  const client = store();
  const page = createPluginsController({ client });
  await page.refresh();
  const earlier = Promise.withResolvers<typeof plugin[]>();
  client.list.mockReturnValueOnce(earlier.promise);
  const reload = page.refresh();
  await page.remove(plugin.id);
  expect(page.getSnapshot().plugins).toEqual([]);
  earlier.resolve([plugin]);
  await reload;
  expect(page.getSnapshot().plugins).toEqual([]);
});

test('failed disable explains the refusal, retry persists and removal survives reopening', async () => {
  const client = store();
  const page = createPluginsController({ client });
  await page.refresh();
  client.setEnabled.mockRejectedValueOnce(new Error('Read only'));
  expect(await page.toggle(plugin.id)).toBe(false);
  expect(page.getSnapshot()).toMatchObject({ error: 'Read only', plugins: [plugin], busyId: null });
  expect(await page.toggle(plugin.id)).toBe(true);
  const reopened = createPluginsController({ client });
  await reopened.refresh();
  expect(reopened.getSnapshot().plugins).toEqual([{ ...plugin, enabled: false }]);
  await reopened.remove(plugin.id);
  await page.refresh();
  expect(page.getSnapshot().plugins).toEqual([]);
});
