import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles/tokens.css';
// The active theme — see `./styles/tokens.css`'s header for the contract this file must honor, and
// `./styles/themes/tovu-admin.css`'s own header for why light-only (Vibecoding's shipped default) is
// the correct match for "the desktop shell should match Jenzi's existing visual language" today. A
// dark theme, if this app ever wants one, is a second import here, not a rewrite of `app.css`.
import './styles/themes/tovu-admin.css';
import './styles/app.css';

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('Jenzi renderer: #root element is missing from index.html');

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
