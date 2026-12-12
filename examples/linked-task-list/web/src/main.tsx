import { createRoot } from 'react-dom/client';
import { createDependencies } from '../../core/app/dependencies.ts';
import type { Telemetry } from '../../core/orchestrator.ts';
import { http, createRequestKey, createWebNavigator, createWebStorage } from './adapters.ts';
import { App } from './App.tsx';
import './styles.css';
import './designs/base.css';
import './designs/ledger.css';
import './designs/console.css';
import './designs/pinboard.css';

const telemetry: Telemetry = {
  errors: { capture(error, { operation }) {
    if (operation !== 'app.render') return;
    // Only a managed preview installs this optional transport. The exported app recovers without one.
    const report = Reflect.get(globalThis, '__jenziPreviewRenderFault');
    if (typeof report === 'function') report(error);
  } },
  observability: { record: () => {} },
};
const dependencies = createDependencies({
  origin: import.meta.env.VITE_BOARD_API ?? 'http://127.0.0.1:5414', http, telemetry,
  navigator: createWebNavigator({ window }), storage: createWebStorage({ window }), requestKey: createRequestKey(),
});
createRoot(document.getElementById('root')!).render(<App dependencies={dependencies} />);
