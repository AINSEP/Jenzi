import { createRoot } from 'react-dom/client';
import { I18nProvider, TooltipLayer } from '@jini-ai/ui';
import { applyAdminTheme, defaultAdminTheme, resolveColorScheme } from '@jini-ai/ui/theme';
import { UiKitProvider } from '@jini-ai/ui/react-kit';
import { createKit, KitProvider, SecretInput, useOverlayContainer, useSecretReveal } from '@jini-ai/ui-kit/react';
import '@jini-ai/ui/settings-dialog.css';
import '@jini-ai/ui/admin-widgets.css';
import '@jini-ai/ui/site-card.css';
import remixiconCss from '@jini-ai/ui/remixicon.css?inline';
import '@jini-ai/ui-kit/react/native/styles.css';
import '@jini-ai/admin/themes/default/admin.css';
import '../styles/classic.css';
import '../styles/shell.css';
import '../styles/pages.css';
import '../styles/assistant.css';
import '../styles/workspace.css';
import { Shell } from './Shell';
import { dictionaries } from '../features/settings/i18n';
import { initialLocale, localePersistence } from '../features/settings/hooks';
import { readShellScheme, themeEnvironment } from './hooks';
import { LivePreviewEntry } from '../features/workspace';
import { livePreviewRoute } from '../shared/paths';

// Mark the bundled font styles so Jini skips its runtime URL lookup in Vite's dependency cache.
const iconStyles = document.createElement('style');
iconStyles.setAttribute('data-jini-remixicon', '');
iconStyles.textContent = remixiconCss;
document.head.append(iconStyles);

const root = document.getElementById('root');
if (!root) throw new Error('Jenzi root element is missing.');
const kit = createKit({}, { id: 'jenzi' });
const uiKit = { components: { SecretInput }, hooks: { useOverlayContainer, useSecretReveal } };
const location = new URL(window.location.href);
const isPreview = location.pathname === livePreviewRoute;
if (isPreview) {
  const preference = readShellScheme() ?? 'system';
  const scheme = resolveColorScheme({ preference }, themeEnvironment);
  applyAdminTheme({ theme: defaultAdminTheme }, themeEnvironment);
  document.documentElement.dataset.colorScheme = scheme;
}
createRoot(root).render(<KitProvider kit={kit}><UiKitProvider kit={uiKit}>
  {isPreview ? <LivePreviewEntry id={location.searchParams.get('app') ?? ''} /> : <I18nProvider dictionaries={dictionaries} initialLocale={initialLocale()} persistence={localePersistence}>
    <Shell />
  </I18nProvider>}
  <TooltipLayer />
</UiKitProvider></KitProvider>);
