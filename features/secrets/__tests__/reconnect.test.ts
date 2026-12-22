import { expect, it } from 'vitest';
import { reconnectsOnSave } from '../src/react/reconnect.ts';

it('warns when an app’s first own token takes over from a connected all-apps one', () => {
  const wide = { id: 'wide', name: 'CLOUDFLARE_API_TOKEN', cloudflare: true as const };
  const save = { name: wide.name, appId: 'pantry' };
  expect(reconnectsOnSave([wide], save)).toBe(true);
  expect(reconnectsOnSave([wide, { id: 'own', ...save }], save)).toBe(false);
});
