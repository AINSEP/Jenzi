import { expect, it } from 'vitest';
import { dictionaries, prepareLocale, translateShell } from '../../../features/settings/src/react/i18n';

it('starts in English without Spanish and prepares both translation paths before switching', async () => {
  expect(dictionaries.es).toBeUndefined();
  expect(await prepareLocale('en')).toBe('en');
  expect(dictionaries.es).toBeUndefined();
  expect(await prepareLocale('es')).toBe('es');
  expect(dictionaries.es?.Settings).toBe('Ajustes');
  expect(translateShell({ locale: 'es', key: 'Settings' })).toBe('Ajustes');
  expect(translateShell({ locale: 'es', key: 'English only' })).toBe('English only');
  expect(translateShell({ locale: 'en', key: 'Settings' })).toBe('Settings');
  expect(dictionaries.en?.['notifications.sound.ding']).toBe('Ding');
});
