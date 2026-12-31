import { SETTINGS_DIALOG_DICTIONARIES } from '@jini-ai/ui';

export const dictionaries: Partial<Record<'en' | 'es', Record<string, string>>> = {
  en: SETTINGS_DIALOG_DICTIONARIES.en,
};

// Jini's provider reads eager entries during render. Finish the import before publishing the locale.
export async function prepareLocale(locale: 'en' | 'es') {
  if (locale === 'es' && !dictionaries.es) {
    try {
      const { spanish } = await import('./spanish');
      dictionaries.es = { ...SETTINGS_DIALOG_DICTIONARIES.es, ...spanish };
    } catch { return 'en'; }
  }
  return locale;
}

export const translateShell = ({ locale, key }: { locale: string; key: string }) =>
  (locale === 'es' ? dictionaries.es?.[key] : undefined) ?? key;
