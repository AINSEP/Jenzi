// jini-first: glue — the forms workspace.write_files accepts for an asset, on Jini's guarded client and content sniffer.
import { readFile } from 'node:fs/promises';
import type { HttpClientPort } from '@jini-ai/core/primitives';
import { sniffContentType } from '@jini-ai/cms/media';
import { createHttpClient, createNodeGuardedHttpPorts, guardedFetch } from '@jini-ai/platform/http/guarded';
import { isBinaryAssetPath } from '../src/shared/contracts.ts';
import { BadRequest } from './bad-request.ts';

/** A file the user attached to the running turn, under the name the assistant was told. */
export type ChatFile = { name: string; path: string };
type Context = { trackClient?: (client: HttpClientPort) => HttpClientPort; files?: ChatFile[]; signal: AbortSignal; ports?: ReturnType<typeof createNodeGuardedHttpPorts> };

// The same ceiling as an asset sent through the tool route.
const maxDownloadBytes = 48 * 1024 * 1024;
// Jini's sniffer recognises the first group. It has no signature for the second.
const sniffableImage = /\.(?:a?png|jpe?g|gif|webp|avif|svg)$/i;
const otherImage = /\.(?:bmp|ico|tiff?|heic|heif)$/i;

/** HTML, JSON and error messages are all UTF-8 without NUL bytes; binary image formats are not. */
function isText(bytes: Buffer) {
  try { return !new TextDecoder('utf-8', { fatal: true }).decode(bytes).includes('\0'); }
  catch { return false; }
}

/** Whether a reply saved under an image name is something other than an image. */
function notAnImage(path: string, type: string, bytes: Buffer) {
  if (type.startsWith('image/')) return false;
  if (otherImage.test(path)) return isText(bytes);
  if (!sniffableImage.test(path)) return false;
  // An SVG may open with a comment or doctype, which the sniffer does not look past.
  return !(/\.svg$/i.test(path) && /^\s*<[!?][\s\S]*<svg[\s>]/.test(bytes.toString('utf8')));
}

async function download(path: string, url: string, { signal, ports = createNodeGuardedHttpPorts({}), trackClient = client => client }: Context) {
  const client = trackClient(createHttpClient({ ...ports, userAgent: 'Jenzi',
    policy: { allowedSchemes: ['https'], denyPrivateAddresses: true, devHostAllowlist: [], maxRedirects: 5,
      connectTimeoutMs: 10_000, maxResponseBytes: maxDownloadBytes, maxDecompressedBytes: maxDownloadBytes } }));
  // Jini resolves, checks and pins every hop, so a redirect cannot reach a private address.
  const response = await guardedFetch({ client, url, timeoutMs: 10_000 },
    { method: 'GET', redirect: 'follow', signal, totalDeadlineMs: 60_000 });
  if (!response.ok) throw new Error(`The server answered ${response.status}.`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const type = sniffContentType({ bytes });
  if (type === 'text/html' || type === 'application/octet-stream'
    && /^text\/html\b/i.test(response.headers.get('content-type') ?? '')) {
    throw new Error('That address returned a web page, not a file. Use a direct link to the file.');
  }
  if (notAnImage(path, type, bytes)) {
    throw new Error('That address did not return an image. Use a direct link to the image file.');
  }
  return bytes;
}

async function attached(name: string, { files = [], signal }: Context) {
  const file = files.find(entry => entry.name === name);
  if (file) return readFile(file.path, { signal });
  throw new Error(files.length
    ? `No attached file is named ${JSON.stringify(name)}. Attached in this turn: ${files.map(entry => JSON.stringify(entry.name)).join(', ')}.`
    : 'No file is attached to this turn. An attachment lasts only for the turn it was sent in; ask the user to attach it again.');
}

function resolve(path: string, source: unknown, context: Context) {
  if (typeof source === 'string') {
    if (source.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(source)) throw new Error('Send asset bytes as standard base64.');
    return Buffer.from(source, 'base64');
  }
  const [entry, ...extra] = typeof source === 'object' && source !== null ? Object.entries(source) : [];
  if (entry && !extra.length && typeof entry[1] === 'string') {
    if (entry[0] === 'attachment') return attached(entry[1], context);
    if (entry[0] === 'url') return download(path, entry[1], context);
  }
  throw new Error('Send base64 text, {"attachment": "name"} or {"url": "https://..."}.');
}

/** One file in the forms a write_files asset takes. `name` labels failures and picks the image check for a URL. */
export async function assetSource(name: string, source: unknown, context: Context): Promise<Uint8Array> {
  try { return await resolve(name, source, context); }
  catch (error) {
    context.signal.throwIfAborted();
    throw new BadRequest(`${name}: ${(error as Error).message}`);
  }
}

/** Every source is read before the caller writes anything, so one bad source fails the whole call. */
export async function assetFiles(value: unknown, context: Context): Promise<Record<string, Uint8Array>> {
  if (value === undefined) return {};
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new BadRequest('Expected an object.');
  const files: Record<string, Uint8Array> = {};
  for (const [path, source] of Object.entries(value)) {
    if (!isBinaryAssetPath(path)) throw new BadRequest(`Unsupported asset path: ${path}`);
    files[path] = await assetSource(path, source, context);
  }
  return files;
}
