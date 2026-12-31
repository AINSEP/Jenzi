import { isValidElement, StrictMode, type ReactNode } from 'react';
import { createRoot, type RootOptions } from 'react-dom/client';
import { I18nProvider, TooltipLayer } from '@jini-ai/ui';
import { mountRecoveringRenderer } from '@jini-ai/ui/browser';
import { resolveColorScheme } from '@jini-ai/ui/theme';
import { UiKitProvider } from '@jini-ai/ui/react-kit';
import { createKit, KitProvider, SecretInput, useOverlayContainer, useSecretReveal } from '@jini-ai/ui-kit/react';
import '@jini-ai/ui/settings-dialog.css';
import '@jini-ai/ui/admin-widgets.css';
import '@jini-ai/ui/site-card.css';
import '@jini-ai/ui/styles/file-tree.css';
import remixiconCss from '@jini-ai/ui/remixicon.css?inline';
import '@jini-ai/ui-kit/react/native/styles.css';
import '@jini-ai/admin/themes/default/admin.css';
import '@jini-ai/chat/react/styles/conversation-list.css';
import '@jini-ai/admin/shell/components/AssistantDock/dock.css';
import '../styles/theme-bridge.css';
import '../styles/shell.css';
import '../styles/pages.css';
import '../styles/assistant.css';
import '../styles/workspace.css';
import '../styles/backdrop.css';
import '../styles/select.css';
import { Shell } from './Shell';
import { JenziAdminKit } from '../composition/admin-kit';
import { dictionaries, prepareLocale, initialLocale, localePersistence } from '../composition/slices/settings';
import { themeEnvironment } from './hooks';
import { bootAppearance, getAppearance } from '../composition/slices/appearance';
import { LivePreview } from '../composition/slices/preview';
import { usePreviewShots } from '../composition/slices/preview-shots';
import { navigation } from './history.hooks';
import { workspaceLandingPath } from '../shared/shell-pages';
import { livePreviewRoute } from '../shared/paths';
import { installPageMeasurements, installRendererTelemetry, rendererReporter } from './browser-telemetry';

// React render failures are owned by the recovery mount. Tovu's listener binding covers the rest.
installRendererTelemetry();
const stopPageMeasurements = installPageMeasurements();
if (import.meta.hot) import.meta.hot.dispose(stopPageMeasurements);

// Mark the bundled font styles so Jini skips its runtime URL lookup in Vite's dependency cache.
const iconStyles = document.createElement('style');
iconStyles.setAttribute('data-jini-remixicon', '');
iconStyles.textContent = remixiconCss;
document.head.append(iconStyles);

const kit = createKit({}, { id: 'jenzi' });
const uiKit = { components: { SecretInput }, hooks: { useOverlayContainer, useSecretReveal } };
const location = new URL(window.location.href);
const isPreview = location.pathname === livePreviewRoute;
// Paint the owner's look before the first render, so a dark install never flashes light.
// The preview window only needs the cached look; the shell also follows later changes.
bootAppearance({ live: !isPreview });
document.documentElement.dataset.colorScheme = resolveColorScheme({ preference: getAppearance().mode }, themeEnvironment);
const openPreview = (id: string) => navigation.navigate({ base: '', routePath: workspaceLandingPath(id, 'Preview') });
function PreviewShots() { usePreviewShots(openPreview); return null; }

// jini-first: glue — Jini's mount always adds StrictMode and has no option to leave it out.
// Jenzi serves React's development build, where StrictMode runs every mount effect twice,
// so every page asked the local server for everything twice.
function createShellRoot(container: Element, options?: RootOptions) {
  const root = createRoot(container, options);
  return { render: (node: ReactNode) => root.render(
    isValidElement<{ children?: ReactNode }>(node) && node.type === StrictMode ? node.props.children : node),
    unmount: () => root.unmount() };
}

const locale = isPreview ? 'en' : await prepareLocale(initialLocale());
mountRecoveringRenderer({
  document, createRoot: createShellRoot, reporter: rendererReporter,
  title: 'Jenzi could not open. Try again, or reload the window.',
  renderIncident: { step: 'Render Jenzi', operation: 'jenzi.ui.root' },
  bootIncident: { step: 'Open Jenzi', operation: 'jenzi.ui.boot' },
  app: <KitProvider kit={kit}><UiKitProvider kit={uiKit}><JenziAdminKit>
    {isPreview ? <LivePreview id={location.searchParams.get('app') ?? ''} /> : <I18nProvider dictionaries={dictionaries} initialLocale={locale} fallbackLocale="en" persistence={localePersistence}>
      <Shell />
    </I18nProvider>}
    <PreviewShots />
    <TooltipLayer />
  </JenziAdminKit></UiKitProvider></KitProvider>,
});
