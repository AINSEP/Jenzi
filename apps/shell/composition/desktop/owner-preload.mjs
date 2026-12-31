import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const updatePreload = fileURLToPath(new URL('./update-preload.ts', import.meta.url));
const memoryPreload = fileURLToPath(new URL('./memory-preload.ts', import.meta.url));
const speechPreload = fileURLToPath(new URL('./speech-preload.ts', import.meta.url));

const sidebarPreload = fileURLToPath(new URL('./sidebar-preferences-preload.ts', import.meta.url));

/** Bundle the fixed owner bridges into the sandboxed owner preload, as Tovu does.
 * @param {{origin: string, preloadPath: string, ownerPaths: readonly string[], userData: string}} options */
export async function bundleOwnerPreload({ origin, preloadPath, ownerPaths, userData }) {
  const outfile = join(userData, 'shell-preload.cjs');
  await build({
    stdin: {
      contents: `import ${JSON.stringify(preloadPath)};
        import { exposeOwnerUpdates } from ${JSON.stringify(updatePreload)};
        import { exposeOwnerSpeechPreload } from ${JSON.stringify(speechPreload)};
        import { exposeOwnerMemoryPreload } from ${JSON.stringify(memoryPreload)};
        import { exposeOwnerSidebarPreferences } from ${JSON.stringify(sidebarPreload)};
        exposeOwnerSidebarPreferences(${JSON.stringify({ origin, paths: ownerPaths })});
        exposeOwnerUpdates(${JSON.stringify({ origin, paths: ownerPaths })});
        exposeOwnerSpeechPreload(${JSON.stringify({ origin, paths: ownerPaths })});
        exposeOwnerMemoryPreload(${JSON.stringify({ origin, paths: ownerPaths })});`,
      sourcefile: 'shell-preload.ts', resolveDir: dirname(preloadPath),
    },
    bundle: true, platform: 'node', format: 'cjs', external: ['electron'], outfile,
  });
  return outfile;
}
