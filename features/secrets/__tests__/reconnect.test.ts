import { expect, it } from 'vitest';
import { reconnectsOnSave } from '../src/react/reconnect.ts';

it('warns when an app’s first own token takes over from a connected all-apps one', () => {
  const wide = { id: 'wide', name: 'CLOUDFLARE_API_TOKEN', cloudflare: true as const };
  const save = { name: wide.name, appId: 'pantry' };
  const other = { ...wide, id: 'other', appId: 'recipes' };
  expect(reconnectsOnSave([other], save)).toBe(false);
  expect(reconnectsOnSave([wide], save)).toBe(true);
  expect(reconnectsOnSave([wide, { id: 'own', ...save }], save)).toBe(false);
});

it('warns for a typed name only when it is the token a connection uses', () => {
  const wide = { id: 'wide', name: 'CLOUDFLARE_API_TOKEN', cloudflare: true as const };
  expect(reconnectsOnSave([wide], { name: 'CLOUDFLARE_API_TOKEN' })).toBe(true);
  expect(reconnectsOnSave([wide], { name: 'CLOUDFLARE_API', appId: 'pantry' })).toBe(false);
});
