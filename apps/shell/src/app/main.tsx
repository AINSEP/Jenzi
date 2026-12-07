import { createRoot } from 'react-dom/client';
import { I18nProvider, TooltipLayer } from '@jini-ai/ui';
import { resolveColorScheme } from '@jini-ai/ui/theme';
import { UiKitProvider } from '@jini-ai/ui/react-kit';
import { createKit, KitProvider, SecretInput, useOverlayContainer, useSecretReveal } from '@jini-ai/ui-kit/react';
import '@jini-ai/ui/settings-dialog.css';
import '@jini-ai/ui/admin-widgets.css';
import '@jini-ai/ui/site-card.css';
import remixiconCss from '@jini-ai/ui/remixicon.css?inline';
import '@jini-ai/ui-kit/react/native/styles.css';
import '@jini-ai/admin/themes/default/admin.css';
import '../themes/bridge.css';
import '../styles/shell.css';
import '../styles/pages.css';
import '../styles/assistant.css';
import '../styles/workspace.css';
import { Shell } from './Shell';
import { dictionaries } from '../features/settings/i18n';
import { initialLocale, localePersistence } from '../features/settings/hooks';
import { themeEnvironment } from './hooks';
import { bootAppearance, getAppearance } from '../features/appearance/runtime';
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
// Paint the owner's look before the first render, so a dark install never flashes light.
// The preview window only needs the cached look; the shell also follows later changes.
bootAppearance({ live: !isPreview });
document.documentElement.dataset.colorScheme = resolveColorScheme({ preference: getAppearance().mode }, themeEnvironment);
createRoot(root).render(<KitProvider kit={kit}><UiKitProvider kit={uiKit}>
  {isPreview ? <LivePreviewEntry id={location.searchParams.get('app') ?? ''} /> : <I18nProvider dictionaries={dictionaries} initialLocale={initialLocale()} persistence={localePersistence}>
    <Shell />
  </I18nProvider>}
  <TooltipLayer />
</UiKitProvider></KitProvider>);
