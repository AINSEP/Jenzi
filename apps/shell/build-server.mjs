import { readFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { build } from 'esbuild';

// Keep the server entry at its original depth. The connectors, linked starter, Vue
// runtime and sample boards also need the original base URL of their own module.
const root = import.meta.dirname;
const stage = resolve(process.argv[2], 'apps/shell');
const server = join(root, 'server');
const options = {
  platform: 'node', target: 'node22', format: 'esm', bundle: true, packages: 'external',
  minifyWhitespace: true, minifySyntax: true,
  plugins: [{
    name: 'jenzi-desktop-resources',
    setup(builder) {
      builder.onLoad({ filter: /package\.json$/ }, async ({ path }) => {
        if (path !== join(root, 'package.json')) return;
        return { contents: await readFile(join(stage, 'package.json'), 'utf8'), loader: 'json' };
      });
      builder.onLoad({ filter: /server\/start\.mjs$/ }, async ({ path }) => {
        const source = await readFile(path, 'utf8');
        const contents = source.replace('packaged ? startScreens : startShellVite', 'startScreens');
        if (contents === source) throw new Error('Expected the Jenzi screen listener selection');
        return { contents, loader: 'js' };
      });
      builder.onLoad({ filter: /server\/(composition\/slices\/(preview|trash|chat)|design\/samples)\.ts$/ }, async ({ path }) => {
        const base = JSON.stringify(relative(server, path));
        const source = await readFile(path, 'utf8');
        return { contents: source.replaceAll('import.meta.url', `new URL(${base}, import.meta.url).href`), loader: 'ts' };
      });
    },
  }],
};
await build({
  ...options, entryPoints: [join(server, 'start.mjs'), join(server, 'app-code-checks.ts')],
  outdir: join(stage, 'server'), outExtension: { '.js': '.mjs' }, splitting: true,
});
