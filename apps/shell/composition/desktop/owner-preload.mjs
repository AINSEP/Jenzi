import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const memoryPreload = fileURLToPath(new URL('./memory-preload.ts', import.meta.url));
const speechPreload = fileURLToPath(new URL('./speech-preload.ts', import.meta.url));

/** Bundle the fixed memory and published voice bridges into the sandboxed owner preload, as Tovu does.
 * @param {{origin: string, preloadPath: string, ownerPaths: readonly string[], userData: string}} options */
export async function bundleOwnerPreload({ origin, preloadPath, ownerPaths, userData }) {
  const outfile = join(userData, 'shell-preload.cjs');
  await build({
    stdin: {
      contents: `import ${JSON.stringify(preloadPath)};
        import { exposeOwnerSpeechPreload } from ${JSON.stringify(speechPreload)};
        import { exposeOwnerMemoryPreload } from ${JSON.stringify(memoryPreload)};
        exposeOwnerSpeechPreload(${JSON.stringify({ origin, paths: ownerPaths })});
        exposeOwnerMemoryPreload(${JSON.stringify({ origin, paths: ownerPaths })});`,
      sourcefile: 'shell-preload.ts', resolveDir: dirname(preloadPath),
    },
    bundle: true, platform: 'node', format: 'cjs', external: ['electron'], outfile,
  });
  return outfile;
}
