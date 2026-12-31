import { basename, dirname } from 'node:path';
import { channel } from 'node:diagnostics_channel';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer, preview } from 'vite';
import { createNativeFolderPicker } from '@jini-ai/cms/fs-files/native-folder-picker';
import { livePreviewRoute } from '../src/shared/paths.ts';
import { addonsPaths, pagePaths } from '../src/shared/shell-pages.ts';
import { createApi } from './api.ts';
import { closeVite } from './close-vite.mjs';
import { startEmbeddedVite } from './embedded-vite.ts';
import { createPortPlan, portInUse } from './port-plan.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const checkoutRoot = resolve(root, '../..');
// Serve the document for legacy bookmarks so the shell can redirect them with their query intact.
const shellPages = new Set([
  livePreviewRoute, ...Object.values(pagePaths),
  '/board', '/admin/addons/plugins', ...Object.keys(addonsPaths).map(panel => '/' + panel),
]);

const jiniPackages = Object.keys(createRequire(import.meta.url)('../package.json').dependencies)
  .filter(name => name.startsWith('@jini-ai/'));

const startup = channel('jenzi.startup');

const emptySourceMap = '//# sourceMappingURL=data:application/json;base64,' +
  Buffer.from('{"version":3,"sources":[],"mappings":""}').toString('base64');

/** @param {string} phase @param {'start'|'end'|'error'} state */
function markStartup(phase, state) {
  if (startup.hasSubscribers) startup.publish({ phase, state, at: performance.now() });
}

/** @template T @param {string} phase @param {() => Promise<T>} work */
export async function startupPhase(phase, work) {
  markStartup(phase, 'start');
  try {
    const result = await work();
    markStartup(phase, 'end');
    return result;
  } catch (error) {
    markStartup(phase, 'error');
    throw error;
  }
}

/** @param {{ packaged?: boolean, scopedWorkspace?: boolean, defaultDataDir?: string, folderPicker?: ReturnType<typeof createNativeFolderPicker>,
 * host?: '127.0.0.1' | '::1', port?: number, portPlan?: import('./port-plan.ts').PortPlan,
 * linkedPreview?: import('./composition/slices/preview.ts').LinkedPreviewListeners, agyConfigHome?: string, repoRoot?: string,
 * pluginSurfaceHandlers?: import('./composition/slices/plugins.ts').PluginSurfaceHandlers, skillFetch?: typeof fetch, providerFetch?: typeof fetch, externalMcpTestOrigin?: string,
 * importSavedCrashes?: Parameters<typeof import('./composition/observability.ts').createObservability>[1],
 * readMemorySnapshot?: import('./composition/observability.ts').ReadMemorySnapshot,
 * renderBrowserPreview?: import('./composition/slices/trash.ts').PreviewRenderer,
 * speechPort?: import('@jini-ai/voice/desktop').TranscriptionPort,
 * guideDirectory?: import('./agent-guidance.ts').GuideDirectory,
 * storeFixture?: import('./composition/slices/store-publishing.ts').StoreFixtureHost,
 * shippingTransport?: import('./composition/slices/shipping.ts').ShippingTransport,
 * easRunner?: import('./composition/slices/expo-build.ts').EasRunner,
 * localServerLanAddress?: () => string | undefined,
 * androidPhoneRun?: import('./android-driver.ts').AndroidPhoneRun,
 * providerAdapters?: import('@jini-ai/agent-runtime/providers/tool-turn').ProviderTurnAdapters,
 * engineCredentials?: Partial<Record<'SUBQ_API_KEY', string>>, warmCliInventory?: boolean, toolCallJsonMaxBytes?: number, evalSession?: boolean }} options */
export async function startShell({
  host = '127.0.0.1', port, portPlan = createPortPlan(port),
  defaultDataDir = join(homedir(), '.jenzi', 'workspace'), repoRoot = checkoutRoot,
  folderPicker = createNativeFolderPicker({ platform: process.platform, env: process.env }),
  packaged = false, evalSession = false, ...apiOptions
} = {}) {
  const shellPort = portPlan.shellPort;
  const url = shellOrigin(host, shellPort);
  const dataDir = resolve(process.env.JENZI_SHELL_DATA_DIR || defaultDataDir);
  validateEvalProfile(evalSession, apiOptions.scopedWorkspace, dataDir);
  const startedAt = Date.now();
  const api = await startupPhase('api', () => createApi({ ...apiOptions, evalSession, dataDir, repoRoot, origin: url, folderPicker, portPlan }));
  api.recordStartup({ name: 'Jenzi API', startedAt, durationMs: Date.now() - startedAt, outcome: 'ready' });
  const listenerStartedAt = Date.now();
  const listen = packaged ? startScreens : startShellVite;
  const server = await listen({ api, host, shellPort, dataDir, storeFixture: apiOptions.storeFixture }).then(server => {
    api.recordStartup({ name: 'Jenzi listener', startedAt: listenerStartedAt,
      durationMs: Date.now() - listenerStartedAt, outcome: 'ready' });
    return server;
  }, async error => {
    api.recordStartup({ name: 'Jenzi listener', startedAt: listenerStartedAt,
      durationMs: Date.now() - listenerStartedAt, outcome: 'failed' });
    // The API owns the restored preview listeners even if Vite never started.
    await api.close().catch(() => console.warn('[Jenzi] Cleanup after shell startup failed.'));
    throw error;
  });
  api.startHistoryCompaction();
  return { url, speechPort: api.speechPort, sessionHeaders: api.sessionHeaders, readApp: api.readApp, memoryPreviews: api.memoryPreviews, stopPhonePreview: api.stopPhonePreview,
    closePreviewWindow: api.closePreviewWindow, recordDesktopCrash: api.recordDesktopCrash,
    ...(evalSession && { resetEvalSession: api.resetEvalSession, evalSessionState: api.evalSessionState }),
    async close() {
      const closing = api.close();
      await Promise.all([closing, api.drainPreviewReplies().then(() => server.close())]);
    } };
}

/** @param {'127.0.0.1' | '::1'} host @param {number} port */
function shellOrigin(host, port) {
  if (host !== '127.0.0.1' && host !== '::1') {
    throw Object.assign(new Error('Jenzi requires a loopback address.'), { code: 'JENZI_SHELL_LOOPBACK_REQUIRED' });
  }
  return `http://${host === '::1' ? '[::1]' : host}:${port}`;
}

/** @param {boolean} evalSession @param {boolean | undefined} scopedWorkspace @param {string} dataDir */
function validateEvalProfile(evalSession, scopedWorkspace, dataDir) {
  if (!evalSession) return;
  if (!scopedWorkspace || basename(dataDir) !== 'profile' ||
      !basename(dirname(dataDir)).startsWith('jenzi-eval-')) {
    throw Object.assign(new Error('Eval session reset requires a disposable, scoped profile.'), { code: 'JENZI_SHELL_EVAL_PROFILE_REQUIRED' });
  }
}

const sketchFonts = () => join(dirname(createRequire(import.meta.url).resolve('@excalidraw/excalidraw')), 'fonts');

/** Jini's drawing canvas asks for its fonts under /excalidraw/fonts. Point Vite at the installed ones; nothing is copied.
 * @type {import('vite').Connect.NextHandleFunction} */
function serveSketchFonts(request, _response, next) {
  request.url = request.url?.replace(/^\/excalidraw\/fonts\//, `/@fs${sketchFonts()}/`);
  next();
}

/** @typedef {Awaited<ReturnType<typeof createApi>>} ShellApi */

/** @type {import('vite').Connect.NextHandleFunction} */
function shellDocument(request, _response, next) {
  const path = request.url?.split('?', 1)[0]?.replace(/\/+$/, '') || '/';
  if (shellPages.has(path)) request.url = '/index.html';
  next();
}

/** @param {{ api: ShellApi, host: string, shellPort: number }} options */
async function startScreens({ api, host, shellPort }) {
  return startEmbeddedVite(() => preview({
    root, configFile: false, envFile: false, appType: 'mpa',
    preview: { host, port: shellPort, strictPort: true, cors: false },
    plugins: [{ name: 'jenzi-screens', configurePreviewServer(server) {
      server.middlewares.use(api.handle);
      server.middlewares.use(shellDocument);
      bindShellUpgrades(server.httpServer, api.admitUpgrade);
    } }],
  })).catch(error => { throw shellError(error, shellPort); });
}

/** @param {{ api: ShellApi, host: string, shellPort: number, dataDir: string,
 * storeFixture: Parameters<typeof createApi>[0]['storeFixture'] }} options */
async function startShellVite({ api, host, shellPort, dataDir, storeFixture }) {
  markStartup('vite', 'start');
  const server = await startEmbeddedVite(() => createServer({
    configFile: false,
    appType: 'mpa',
    define: {
      '__JENZI_STORE_FIXTURE__': JSON.stringify(Boolean(storeFixture)),
      '__PREBLURRED_WALLPAPER__': JSON.stringify(process.env.SHELL_PREBLURRED_WALLPAPER === '1'),
    },
    root,
    cacheDir: resolve(dataDir, '.vite'),
    esbuild: { jsx: 'automatic' },
    // One browser copy of React and of each Jini package. pnpm installs a second copy of a package
    // when two workspace packages resolve its peers differently, and then the provider from one copy
    // is invisible to the hook in the other (the assistant pane crashed with "need ChatSurfacesProvider").
    resolve: { dedupe: ['react', 'react-dom', ...jiniPackages] },
    // Scan the optional engine up front so opening Design does not start a
    // second optimizer generation with a different React module in this tab.
    // Deep Jini hook paths are listed too: one found late (after the cache was
    // built) is bundled in a new generation with its own React -> black window.
    // No dependency source maps: they were 48 MB of the bundle's 76 MB, and esbuild holds them while it builds
    // (about 1 GB at launch after a dependency change). Stack traces inside a package name the bundle instead.
    // Each file carries an empty map: Vite gives a file with none a generated inline one, which served
    // 173 MB of dependency code instead of 33 MB and raised the memory of every launch.
    optimizeDeps: { esbuildOptions: { sourcemap: false, footer: { js: emptySourceMap } }, include: ['@jenzi/preview > qrcode.react', '@jini-ai/canvas/board', '@jini-ai/canvas/adapters/grapesjs', '@jini-ai/canvas/adapters/excalidraw', '@jini-ai/canvas/adapters/parse5', '@jini-ai/canvas/html-editor',
      // The shell-root AdminKit imports these; list them with the rest of its deep paths.
      '@jini-ai/chat/browser/agent-inventory', '@jini-ai/chat/core', '@jini-ai/chat/transports/http', '@jini-ai/plugins/host',
      '@jini-ai/ui/mcp-ui/surfaces', '@jini-ai/ui/renderers', '@jini-ai/ui/theme', '@jini-ai/ui/visible-interval', '@jini-ai/ui-kit/react/native', '@excalidraw/excalidraw', '@jenzi/design > @jini-ai/ui', '@jenzi/design > parse5', '@jenzi/design > html2canvas-pro', '@jenzi/design > @jini-ai/sidecar/respawn-policy', '@jini-ai/admin/shell/hooks/use-sidebar-empty-click-toggle.hooks',
      '@jini-ai/admin/react/sidebar-customization', '@jini-ai/agentic/dom', '@jini-ai/ui/sortable', '@jini-ai/ui/sortable/react',
      '@jini-ai/admin/screens/plugins/PluginRow', '@jini-ai/admin/screens/plugins/AgentPluginRow',
      '@jini-ai/admin/screens/plugins/AgentPluginSurfaceFrame', '@jini-ai/admin/screens/plugins/hooks/use-admin-surface-frame.hooks',
      '@jini-ai/admin/screens/plugins/rules', '@jini-ai/admin/screens/plugins/rules-context', '@jini-ai/ui/tab-strip', '@jini-ai/ui-kit/react', '@jini-ai/admin/react/kit', '@jini-ai/ui/admin-widgets', '@jini-ai/agent-plugins/admin-surfaces', '@jini-ai/ui/panel-kit', '@jini-ai/admin/shell/lib/execution-settings-ledger',
      '@jini-ai/admin/shell/lib/settings-refresh-bus', '@jini-ai/admin/shell/components/AssistantDock/local-cli-selection-echo',
      '@jini-ai/admin/shell/lib/stored-credential-endpoint', '@jini-ai/admin/shell/components/AdminByokKeyPanel.hooks',
      '@jenzi/ai-providers > @jini-ai/integrations/react/admin-credentials/AdminByokKeyPanel',
      '@jenzi/ai-providers > @jini-ai/integrations/react/admin-credentials/byok-footer-status',
      '@jenzi/ai-providers > @jini-ai/integrations/media-providers/catalog',
      '@jenzi/voice-input > @jini-ai/voice/react', '@jenzi/voice-input > @jini-ai/voice/browser',
      '@jini-ai/admin/screens/observability/Observability',
      '@jini-ai/admin/screens/observability/api/observability-api',
      '@jini-ai/admin/screens/observability/hooks/observability-status-dependencies.hooks',
      '@jini-ai/admin/screens/observability/hooks/recent-server-errors-dependencies.hooks',
      '@jini-ai/admin/screens/observability/hooks/use-observability-status.hooks',
      '@jini-ai/admin/screens/observability/hooks/use-recent-server-errors.hooks',
      '@jini-ai/admin/screens/observability/hooks/use-recent-error-item.hooks',
      '@jini-ai/admin/screens/observability/hooks/use-observability-tab.hooks',
      '@jini-ai/admin/screens/observability/hooks/use-queries-tab.hooks',
      '@jini-ai/admin/screens/observability/observability-i18n', '@jini-ai/ui/core', '@jini-ai/ui/fetch-query', '@jini-ai/ui/resource-monitor',
      '@jenzi/shipping > @jini-ai/devops/source-control/react/ProvidersTab',
      '@jenzi/shipping > @jini-ai/devops/source-control/react/hooks/use-source-control-credentials.hooks',
      '@jenzi/shipping > @jini-ai/devops/deploy/react/rules',
      '@jenzi/shipping > @jini-ai/admin/react/kit',
      // The hook imports AdminKit relatively. Optimize it from the same shell package
      // as the top-level AdminKitProvider, not Ship's separate pnpm peer installation.
      '@jini-ai/admin/screens/import-export/GitBackupCard',
      '@jini-ai/admin/screens/import-export/hooks/use-git-backup.hooks',
      '@jenzi/shipping > @jini-ai/core/agent-handles',
      '@jenzi/shipping > @jini-ai/admin/shell/components/SecretInput/SecretInput',
      '@jenzi/shipping > @jini-ai/admin/shell/components/line-icon',
      '@jenzi/shipping > @jini-ai/admin/shell/lib/ascii-slug',
      '@jenzi/shipping > @jini-ai/admin/shell/lib/viewer-time-zone',
      '@jenzi/shipping > @jini-ai/admin/shell/lib/descriptor-i18n',
      '@jenzi/shipping > @jini-ai/admin/source-control/source-control-i18n',
      '@jenzi/shipping > @jini-ai/admin/security',
      '@jenzi/shipping > @jini-ai/platform/secrets/credential-token',
      '@jenzi/shipping > @jini-ai/ui/fetch-query', '@jenzi/shipping > @jini-ai/ui-kit/react',
      '@jini-ai/admin/screens/skills/Skills', '@jini-ai/admin/screens/skills/Skills.hooks',
      '@jini-ai/admin/screens/skills/skill-upload', '@jini-ai/admin/screens/skills/skill-failure',
      '@jini-ai/admin/screens/skills/use-skill-confirmation.hooks', '@jini-ai/admin/screens/plugins/PackageFilesModal',
      '@jini-ai/admin/shell/components/InstallTabCard/InstallTabCard', '@jini-ai/admin/shell/components/PlainTextBlocks',
      '@jini-ai/admin/agent-plugins/react', '@jini-ai/ui/preview-modal-shell', '@jini-ai/core/admin-runtime',
      '@jini-ai/agentic/react/skills/api', '@jini-ai/agentic/react/skills/use-skills.hooks',
      '@jini-ai/agentic/react/skills/use-skill-files.hooks', '@jini-ai/agentic/react/skills/use-skill-install.hooks',
      '@jini-ai/admin/screens/integrations/api/integrations-api',
      '@jini-ai/admin/screens/settings/external-mcp-settings-binding', '@jini-ai/admin/screens/settings/ExternalMcpToolPicker.hooks',
      '@jini-ai/admin/screens/settings/hooks/use-external-mcp-tool-picker.hooks',
      '@jini-ai/admin/screens/settings/hooks/use-external-mcp-oauth-connect.hooks', '@jini-ai/admin/screens/settings/external-mcp-i18n',
      '@jini-ai/admin/screens/settings/external-mcp-drift-copy', '@jini-ai/admin/screens/settings/external-mcp-connection-drift',
      '@jini-ai/admin/screens/settings/external-mcp-tool-drift', '@jini-ai/admin/screens/settings/rules',
      '@jini-ai/admin/shell/components/ConfirmActionDialog', '@jini-ai/admin/shell/lib/version-conflict',
      '@jini-ai/mcp/react/external-mcp/ExternalMcpSettingsPanel', '@jini-ai/mcp/react/external-mcp/ExternalMcpSettingsPanel.hooks',
      '@jini-ai/mcp/react/external-mcp/hooks/use-external-mcp.hooks', '@jini-ai/mcp/react/external-mcp/hooks/use-external-mcp-admissions.hooks',
      '@jini-ai/ui/browser', '@jini-ai/admin/browser'] },
    server: { host, port: shellPort, strictPort: true, hmr: false, cors: false,
      fs: { allow: [root, resolve(checkoutRoot, 'node_modules'), resolve(checkoutRoot, 'features/ai-providers'), resolve(checkoutRoot, 'features/voice-input'), resolve(checkoutRoot, 'features/terminal/src/react'),
        resolve(checkoutRoot, 'features/plugins/src/react'), resolve(checkoutRoot, 'features/agent-plugins/src/react'),
        resolve(checkoutRoot, 'features/skills/src/react'), resolve(checkoutRoot, 'features/skills/src/scope.ts'),
        resolve(checkoutRoot, 'features/observability/src/react'), resolve(checkoutRoot, 'features/observability/src/index.ts'),
        resolve(checkoutRoot, 'features/app-backend/src/react'), resolve(checkoutRoot, 'features/app-backend/node_modules'),
        resolve(checkoutRoot, 'features/appearance/src/react'), resolve(checkoutRoot, 'features/appearance/src/shared'),
        resolve(checkoutRoot, 'features/appearance/src/themes'),
        resolve(checkoutRoot, 'features/apps/src/react'), resolve(checkoutRoot, 'features/apps/src/contract.ts'),
        resolve(checkoutRoot, 'features/preview/src/react'), resolve(checkoutRoot, 'features/preview/src/contract.ts'),
        resolve(checkoutRoot, 'features/chat/src/react'), resolve(checkoutRoot, 'features/chat/src/contract.ts'),
        resolve(checkoutRoot, 'features/chat/src/attachment-policy.ts'),
        resolve(checkoutRoot, 'features/design/src/react'), resolve(checkoutRoot, 'features/design/src/contract.ts'),
        resolve(checkoutRoot, 'features/integrations/src/react'), resolve(checkoutRoot, 'features/integrations/src/scope.ts'),
        resolve(checkoutRoot, 'features/store-publishing/src/react'), resolve(checkoutRoot, 'features/store-publishing/src/index.ts'),
        resolve(checkoutRoot, 'features/shipping/src/react'), resolve(checkoutRoot, 'features/shipping/node_modules'),
        resolve(checkoutRoot, 'features/sidebar-links/src/react'), resolve(checkoutRoot, 'features/settings/src/react'),
        resolve(checkoutRoot, 'features/secrets/src/react'), resolve(checkoutRoot, 'features/trash/src/react')],
        deny: ['**/apps/shell/composition/desktop/**', '**/react-previews/**',
          '**/.env*', '**/secrets.json*', '**/.jenzi-secrets-key*', '**/.jenzi-integrations-key*', '**/integrations.sqlite*', '**/traces/*.sqlite*', '**/.trash-apps/**', '*.{crt,pem}', '**/.git/**', '**/ADS-memory/**', '**/.claude/**', '**/features/app-backend/src/server/**', '**/features/appearance/src/server/**', '**/features/apps/src/server/**', '**/features/chat/src/server/**', '**/features/design/src/server/**', '**/features/preview/src/server/**', '**/features/observability/src/server/**', '**/features/secrets/src/server/**', '**/features/store-publishing/src/server/**', '**/features/shipping/src/server/**', '**/features/terminal/src/server/**', '**/features/trash/src/server/**'] } },
    plugins: [{ name: 'jenzi-local-tools', configureServer(vite) { vite.middlewares.use(api.handle); vite.middlewares.use(serveSketchFonts);
      vite.middlewares.use(shellDocument); } }],
  })).catch(error => {
    markStartup('vite', 'error');
    throw error;
  });
  try {
    bindShellUpgrades(server.httpServer, api.admitUpgrade);
    await server.listen();
  } catch (error) {
    markStartup('vite', 'error');
    await closeVite(server).catch(() => {});
    throw shellError(error, shellPort);
  }
  markStartup('vite', 'end');
  return { close: () => closeVite(server) };
}

/** @param {unknown} error @param {number} shellPort */
function shellError(error, shellPort) {
  if (!portInUse(error)) return error;
  return Object.assign(new Error(`Jenzi shell port ${shellPort} is in use. Set JENZI_PORT to a free port in the range.`),
    { code: 'JENZI_SHELL_PORT_IN_USE' });
}

/** @param {import('vite').ViteDevServer['httpServer']} http @param {ShellApi['admitUpgrade']} admitUpgrade */
function bindShellUpgrades(http, admitUpgrade) {
  // Vite installs a socket listener even with HMR disabled. Gate it before
  // it can send a 101, and give exactly one handler ownership of the socket.
  if (http) {
    const upgrades = http.rawListeners('upgrade');
    http.removeAllListeners('upgrade');
    http.on('upgrade', (request, socket, head) => {
      // Node drops its own 'error' listener when it hands over an upgraded socket, so a client that
      // resets the connection (a page reloading mid-handshake) would otherwise crash the shell.
      socket.on('error', () => socket.destroy());
      const allowed = admitUpgrade(request);
      const protocol = request.headers['sec-websocket-protocol'];
      if (allowed && upgrades.length && request.url?.split('?', 1)[0] === '/' &&
          (protocol === 'vite-hmr' || protocol === 'vite-ping')) {
        for (const listener of upgrades) listener.call(http, request, socket, head);
        return;
      }
      const status = allowed ? '404 Not Found' : '403 Forbidden';
      socket.end('HTTP/1.1 ' + status + '\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    });
  }
}
