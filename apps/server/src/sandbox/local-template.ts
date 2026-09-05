/**
 * @file A starter Vite + React + Tailwind project, tuned for a local child process.
 *
 * Why this exists rather than importing Jini's:
 * `@jini-ai/sandbox` ships `DEFAULT_VITE_REACT_TEMPLATE`, and the reuse plan calls it "the
 * reference template". It is — to read. It cannot be imported here, for two independent reasons,
 * both verified against source rather than assumed:
 *
 *  1. It is exported from `./e2b`, not `./core` (`sandbox/src/e2b/index.ts:11`), and that barrel
 *     also exports `createE2bSandboxProvider` from `provider.ts`, whose line 16 is
 *     `import { Sandbox } from '@e2b/code-interpreter'`. Node executes whatever the static import
 *     graph reaches — the exact reason `core/index.ts:8-11` gives for the package having no `.`
 *     export — so `import { DEFAULT_VITE_REACT_TEMPLATE } from '@jini-ai/sandbox/e2b'` would drag
 *     the E2B SDK into a driver that has nothing to do with E2B, and require installing an
 *     optional peer dependency to run a local child process.
 *  2. Its `vite.config.js` sets `hmr: false` (`default-vite-react-template.ts:53`). Stage 5a's
 *     acceptance criterion is "saving again hot-reloads it". Copied verbatim, the template fails
 *     the acceptance test it was cited to satisfy.
 *
 * Everything else is deliberately identical to Jini's — same dependency set, same entry files,
 * same placeholder screen — because `core/ports.ts:34-38` asks adapters for "the same project
 * producing identical observable results on any of them". The diff is confined to what genuinely
 * differs between a forwarded microVM host and a loopback port, listed on each constant below.
 *
 * Architectural role:
 * A convenience export, exactly as Jini's is. `SandboxProviderPort`/`SandboxSession` know nothing
 * about Vite or React, and this driver does not mount this template on `boot()` — scaffolding is
 * the host's job (`sandbox/README.md:139-144`). A host calls `mountFiles(LOCAL_VITE_REACT_TEMPLATE)`,
 * then `installDependencies()`, then `startProcess('npm', ['run', 'dev'])`.
 *
 * Which npm, and which Node:
 * Neither is `PATH`'s. `'npm'` and `'node'` are names the session resolves against the runtime it
 * was built with (`runtime.ts`), and that runtime's `bin` directory leads `PATH` for every process
 * spawned here. That is what makes the two scripts below well-defined rather than dependent on the
 * user's machine: `dev` is `vite`, reached through `node_modules/.bin/vite`, whose shebang is
 * `#!/usr/bin/env node` — so without the `PATH` prefix the dev server would run on a different Node
 * than the `npm install` that produced it. Verified end to end with the system Node removed from
 * `PATH`: install, dev server, and an HTTP 200 from the preview port, all on the pinned runtime.
 */
import type { SandboxFile } from '@jini-ai/sandbox/core';

/**
 * Identical to Jini's `PACKAGE_JSON` except the dev script. Jini's is `vite --host`, which binds
 * `0.0.0.0` — correct inside a microVM whose only route in is E2B's forwarder, wrong here, where
 * it would publish LLM-authored code to every machine on the user's network. The bind address is
 * set in `vite.config.js` below instead, so `dev` stays a bare `vite`.
 */
const PACKAGE_JSON = `{
  "name": "sandbox-app",
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "vite build",
    "preview": "vite preview"
  },
  "dependencies": {
    "react": "^18.2.0",
    "react-dom": "^18.2.0"
  },
  "devDependencies": {
    "@vitejs/plugin-react": "^4.0.0",
    "vite": "^4.3.9",
    "tailwindcss": "^3.3.0",
    "postcss": "^8.4.31",
    "autoprefixer": "^10.4.16"
  }
}
`;

/**
 * The one file that genuinely differs. Three changes from Jini's, each forced by "local child
 * process" rather than by taste:
 *
 *  - `port: Number(process.env.PORT) || 5173`. The session allocates a free port per boot and
 *    exports it as `PORT` into every process it spawns, so `getPreview()` knows where to look
 *    without the caller having to pass `--port` through the neutral `startProcess(command, args)`
 *    signature. A fixed 5173 would collide the moment two apps preview at once, which is Stage 5b.
 *  - `host: '127.0.0.1'`. Loopback only. See `PACKAGE_JSON` above.
 *  - `hmr` left at its default (on). Jini's disables it; Stage 5a's acceptance requires it.
 *
 * `strictPort: true` is kept from Jini's, and matters more here: with it false, Vite silently
 * moves to the next free port and `getPreview()` would then poll a port nothing is listening on
 * and report `'timeout'` for a dev server that started fine. Failing loudly on a taken port is
 * what lets the session surface a real `'port-in-use'` instead.
 *
 * `allowedHosts` is dropped rather than edited — Jini's lists `.e2b.app`/`.e2b.dev` because a
 * forwarded public host arrives in the `Host` header. Loopback needs no entry.
 */
const VITE_CONFIG = `import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: Number(process.env.PORT) || 5173,
    strictPort: true
  }
})
`;

/** Byte-identical to Jini's `TAILWIND_CONFIG`. */
const TAILWIND_CONFIG = `/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {},
  },
  plugins: [],
}
`;

/** Byte-identical to Jini's `POSTCSS_CONFIG`. */
const POSTCSS_CONFIG = `export default {
  plugins: {
    tailwindcss: {},
    autoprefixer: {},
  },
}
`;

/** Byte-identical to Jini's `INDEX_HTML`. */
const INDEX_HTML = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Sandbox App</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.jsx"></script>
  </body>
</html>
`;

/** Byte-identical to Jini's `MAIN_JSX`. */
const MAIN_JSX = `import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import './index.css'

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
`;

/** Byte-identical to Jini's `APP_JSX`. */
const APP_JSX = `function App() {
  return (
    <div className="min-h-screen bg-gray-900 text-white flex items-center justify-center p-4">
      <div className="text-center max-w-2xl">
        <p className="text-lg text-gray-400">
          Sandbox Ready<br/>
          Start building your React app with Vite and Tailwind CSS!
        </p>
      </div>
    </div>
  )
}

export default App
`;

/** Byte-identical to Jini's `INDEX_CSS`. */
const INDEX_CSS = `@tailwind base;
@tailwind components;
@tailwind utilities;

body {
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, sans-serif;
  background-color: rgb(17 24 39);
}
`;

/**
 * The same starter app Jini's `DEFAULT_VITE_REACT_TEMPLATE` produces, with the loopback/HMR
 * changes documented on `VITE_CONFIG` and `PACKAGE_JSON`. Same file list, same order, so a diff
 * against Jini's array shows only the two files that were meant to change.
 */
export const LOCAL_VITE_REACT_TEMPLATE: readonly SandboxFile[] = [
  { path: 'package.json', content: PACKAGE_JSON },
  { path: 'vite.config.js', content: VITE_CONFIG },
  { path: 'tailwind.config.js', content: TAILWIND_CONFIG },
  { path: 'postcss.config.js', content: POSTCSS_CONFIG },
  { path: 'index.html', content: INDEX_HTML },
  { path: 'src/main.jsx', content: MAIN_JSX },
  { path: 'src/App.jsx', content: APP_JSX },
  { path: 'src/index.css', content: INDEX_CSS },
];
