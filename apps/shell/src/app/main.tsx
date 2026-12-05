import { createRoot } from 'react-dom/client';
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

// Mark the bundled font styles so Jini skips its runtime URL lookup in Vite's dependency cache.
const iconStyles = document.createElement('style');
iconStyles.setAttribute('data-jini-remixicon', '');
iconStyles.textContent = remixiconCss;
document.head.append(iconStyles);

const root = document.getElementById('root');
if (!root) throw new Error('Jenzi root element is missing.');
const kit = createKit({}, { id: 'jenzi' });
const uiKit = { components: { SecretInput }, hooks: { useOverlayContainer, useSecretReveal } };
createRoot(root).render(<KitProvider kit={kit}><UiKitProvider kit={uiKit}><Shell /></UiKitProvider></KitProvider>);
