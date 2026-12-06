import { createRoot } from 'react-dom/client';
import { createDependencies } from '../../../packages/core/app/dependencies.ts';
import { App } from './App.tsx';
import './styles.css';
import './designs/base.css';
import './designs/ledger.css';
import './designs/console.css';
import './designs/pinboard.css';

const dependencies = createDependencies({ origin: import.meta.env.VITE_BOARD_API ?? 'http://127.0.0.1:5414', fetcher: globalThis.fetch.bind(globalThis) });
createRoot(document.getElementById('root')!).render(<App dependencies={dependencies} />);
