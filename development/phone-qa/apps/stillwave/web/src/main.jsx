import React from 'react';
import { createRoot } from 'react-dom/client';
import { KitErrorBoundary } from '@jini-ai/ui';
import App from './App';

createRoot(document.getElementById('root')).render(
  <KitErrorBoundary title="This app could not open. Try again to reopen it."
    onError={error => globalThis.__jenziPreviewRenderFault?.(error)}>
    <App />
  </KitErrorBoundary>,
);
