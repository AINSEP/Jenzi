import { createHash } from 'node:crypto';
import { ToolInputError } from '@jini-ai/core';
import { redactSecretShapes } from '@jini-ai/diagnostics/redaction/secrets-only';
import type { PublishExportReport } from '@jini-ai/devops/deploy/site/static-publish/types';
import { sourceInventory } from './artifacts.ts';

export type SavedWeb = {
  files: Record<string, string>; revision: string; skipped?: { path: string; reason: string }[]; assetBytes?: Record<string, Uint8Array>;
  assetMetadata?: Record<string, { sha256: string; size: number }>; html?: string | null; assets?: { script: string; style: string } | null;
};
// Both providers hold the complete reviewed build in memory. Match the preview frame budget because bundled dependencies can outweigh source.
export const maxCompiledPageBytes = 8 * 1024 * 1024;
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const privateData = /(?:application\/x-jenzi-preview|data-jenzi-entry|__jenziPreview|VITE_BOARD_API|app\.sqlite|file:\/\/|(?:\/Users|\/home|\/private\/var|\/tmp)\/|[A-Z]:\\Users\\|https?:\/\/(?:localhost|127(?:\.\d+){3}|\[::1\])(?:[:/]|$))/i;
const blocked = () => { throw new ToolInputError({ message: 'Ship needs a compiled public web build of at most 8 MiB without credentials, private paths or Preview URLs.' }); };

/** Immutable strings retain the exact reviewed bytes. The proof identifies the compiled file set,
 * including its dependency pins, without putting the source, app ID or local paths on the site.
 * @complexity Linear in saved and compiled bytes, with separate source and compiled budgets. */
export function pagesArtifact(id: string, saved: SavedWeb, token: string) {
  const { assets, files, revision } = saved;
  const manifest = files['package.json'];
  if (!manifest || !assets?.script.trim()) return blocked();
  const { digest: sourceDigest } = sourceInventory(files, id, revision);
  const dependencyDigest = sha(manifest);
  const html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<title>Web app</title>' + (assets.style ? '<link rel="stylesheet" href="./app.css">' : '')
    + '</head><body><div id="root"></div><script defer src="./app.js"></script></body></html>';
  const entries = [{ outputFile: 'app.js', data: assets.script, contentType: 'text/javascript' }];
  if (assets.style) entries.push({ outputFile: 'app.css', data: assets.style, contentType: 'text/css' });
  let bytes = Buffer.byteLength(html) + 64;
  for (const { data } of entries) {
    bytes += Buffer.byteLength(data);
    if (bytes > maxCompiledPageBytes || privateData.test(data) || data.includes(token)
      || redactSecretShapes({ text: data, policy: { codeAware: true } }).redactions) return blocked();
  }
  const digest = sha(JSON.stringify([dependencyDigest, sha(html), ...entries.map(({ outputFile, data }) => [outputFile, sha(data)])]));
  entries.push({ outputFile: 'jenzi-proof.txt', data: digest, contentType: 'text/plain' });
  function report(outputDir: string): PublishExportReport {
    return { outputDir, routes: { succeeded: [{ path: '/', kind: 'page', outputFile: 'index.html', contentType: 'text/html', data: html }], failed: [] },
      assets: { succeeded: entries.map(entry => ({ ...entry, url: '/' + entry.outputFile, data: Buffer.from(entry.data) })), failed: [] },
      skippedManifestEntries: [], unreferencedThemeFiles: [], droppedReferences: [] };
  }
  return { sourceDigest, dependencyDigest, revision, digest, report };
}
