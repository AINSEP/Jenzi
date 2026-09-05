import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import remixiconCss from '@jini-ai/ui/remixicon.css?inline';
import App from './App';
import './styles/tokens.css';
// The ACTIVE theme — swapping the whole app's look is changing this one import (and nothing
// else) to a different `./styles/themes/*.css` file. See `./styles/tokens.css`'s header for the
// contract this and every other theme file must honor.
import './styles/themes/tovu-admin.css';
import './styles/app.css';

/**
 * `@jini-ai/ui`'s `RemixIcon` (used by `@jini-ai/chat/react`'s `<ChatPane>` for its send/attach/
 * runtime-picker glyphs) loads its own default webfont/CSS via `new URL('./remixicon-font/
 * remixicon.css', import.meta.url)` inside a runtime `<link>` injection. Under Vite's dev-server
 * dependency pre-bundling that URL resolves relative to the flattened `.vite/deps/` chunk the
 * component ends up in, not its real package location — confirmed live here as a 404 for
 * `.../node_modules/.vite/deps/remixicon-font/remixicon.css`, the same defect Tovu's own
 * `apps/admin/src/main.tsx` documents hitting for the identical reason (an `import.meta.url`-
 * relative asset reference a bundler cannot rewrite for code it treats as an opaque dependency).
 *
 * Fix, copied from that precedent: a plain `?inline` import runs the file through Vite's real CSS
 * pipeline instead, so the nested `url(./remixicon.woff2)` font reference resolves and hashes
 * correctly, and we inject the processed CSS text ourselves as a `<style data-jini-remixicon>` —
 * the exact override marker `RemixIcon`'s own `ensureRemixIconStylesheet()` checks for before
 * attempting its (broken-in-this-bundler) default, so that runtime injection never fires. Must run
 * before the first `RemixIcon` mounts, hence top-level here rather than inside a component.
 */
const remixiconStyle = document.createElement('style');
remixiconStyle.setAttribute('data-jini-remixicon', '');
remixiconStyle.textContent = remixiconCss;
document.head.appendChild(remixiconStyle);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
