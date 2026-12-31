// jini-first: glue — the assistant's form of the app Media screen. Jini's media tools bind its CMS store, not an app's folder.
import type { CapabilityDef, CapabilityInputSchema } from '@jini-ai/core/contracts/capabilities';
import type { ToolEffect } from '../src/shared/engine-policy.ts';
import { AppMediaConflict, AppMediaMissing, readyAppMedia } from './app-media.ts';
import { assetSource, type ChatFile } from './asset-sources.ts';
import { BadRequest } from './bad-request.ts';

export type AppMediaTool = 'app_media.list' | 'app_media.upload' | 'app_media.replace' | 'app_media.update' | 'app_media.delete';

const appId = { type: 'string', description: 'App ID from apps.list. Required in main chat. An app chat defaults to its own app.' };
const id = { type: 'string', description: 'The file name, as app_media.list returns it in id.' };
const source = { type: 'object',
  description: 'The file bytes as one of {"attachment": "name"} for a file attached to this turn, {"url": "https://..."} or {"base64": "..."}. For generated media, use {"generated": "ref"} only if the generator returned a Media reference for this app and run. A filename is not a reference.' };
const metadata = { type: 'object',
  description: 'Any of title, alt, caption, credit, description, cssClass, htmlAttributes and slug (text), and width and height (positive integers or null).' };

export const appMediaCapabilities: Record<AppMediaTool, { description: string; risk: 'read' | 'write'; inputExample?: CapabilityDef['inputExample'] }
  & Omit<CapabilityInputSchema, 'type'>> = {
  'app_media.list': {
    description: 'List the files in one app’s Media library.\n' +
      'Use when: finding a file’s id, version or details in an app’s Media page.\n' +
      'Don\'t use when: reading source files — use workspace.read instead.\n' +
      'Arguments: appId (optional in an app chat).\n' +
      'Returns: files, each with id, title, alt, caption, credit, contentType, byteSize, sha256 and version.\n' +
      'Side effects: None.\n' +
      'Fails when: the app has no usable workspace.\n' +
      'Keywords: media library, images, uploads, list files. Example requests: "What is in this app’s media?"',
    risk: 'read', properties: { appId }, inputExample: {},
  },
  'app_media.upload': {
    description: 'Add a new file to one app’s Media library.\n' +
      'Use when: the user wants a file or image saved to an app’s Media page.\n' +
      'Don\'t use when: a file with that name exists — use app_media.replace; adding an asset to app source — use workspace.write_files.\n' +
      'Arguments: filename, source, and optional metadata and appId.\n' +
      'Returns: the new file’s details.\n' +
      'Side effects: Writes one file in the app’s Media folder.\n' +
      'Fails when: the name is taken or not portable, the file is empty or over 48 MiB, or the source cannot be read.\n' +
      'Keywords: upload media, save generated audio, add image, save attachment. Example requests: "Add the attached logo to Media."',
    risk: 'write', properties: { appId, filename: { type: 'string', description: 'The name to save the file under, with its extension.' }, source, metadata },
    required: ['filename', 'source'], inputExample: { filename: 'logo.png', source: { attachment: 'logo.png' } },
  },
  'app_media.replace': {
    description: 'Replace the bytes of a file in one app’s Media library, keeping its name and details.\n' +
      'Use when: the user wants a newer version of an existing Media file.\n' +
      'Don\'t use when: the file is new — use app_media.upload; only its details change — use app_media.update.\n' +
      'Arguments: id, source, and optional appId.\n' +
      'Returns: the file’s new details.\n' +
      'Side effects: Overwrites the file.\n' +
      'Fails when: the file does not exist, is empty or over 48 MiB, or the source cannot be read.\n' +
      'Keywords: replace media, swap image, new version. Example requests: "Replace hero.png with the attached picture."',
    risk: 'write', properties: { appId, id, source }, required: ['id', 'source'],
    inputExample: { id: 'hero.png', source: { attachment: 'hero.png' } },
  },
  'app_media.update': {
    description: 'Edit the title, alt text, caption and other details of a file in one app’s Media library.\n' +
      'Use when: the user wants a Media file’s details changed.\n' +
      'Don\'t use when: the file’s bytes change — use app_media.replace.\n' +
      'Arguments: id, metadata, optional expectedVersion from app_media.list, and optional appId.\n' +
      'Returns: the file’s new details.\n' +
      'Side effects: Saves the details; the file itself does not change.\n' +
      'Fails when: the file does not exist, a value is invalid, or expectedVersion is out of date.\n' +
      'Keywords: alt text, caption, rename title, image details. Example requests: "Give hero.png the alt text Team photo."',
    risk: 'write', properties: { appId, id, metadata, expectedVersion: { type: 'integer' } }, required: ['id', 'metadata'],
    inputExample: { id: 'hero.png', metadata: { alt: 'Team photo' } },
  },
  'app_media.delete': {
    description: 'Permanently delete a file from one app’s Media library. It does not go to Trash.\n' +
      'Use when: the user asks to delete a Media file.\n' +
      'Don\'t use when: deleting app source files — use workspace.delete_files.\n' +
      'Arguments: id and optional appId.\n' +
      'Returns: purged true.\n' +
      'Side effects: Removes the file and its details after the owner approves the card.\n' +
      'Fails when: the file does not exist or the owner does not approve.\n' +
      'Keywords: delete media, remove image, remove upload. Example requests: "Delete old-logo.png from Media."',
    risk: 'write', properties: { appId, id }, required: ['id'], inputExample: { id: 'old-logo.png' },
  },
};

export const appMediaEffects = {
  'app_media.list': ['read'], 'app_media.upload': ['write'], 'app_media.replace': ['write'],
  'app_media.update': ['write'], 'app_media.delete': ['delete'],
} as const satisfies Record<AppMediaTool, readonly ToolEffect[]>;

export const isAppMediaTool = (tool: string): tool is AppMediaTool => Object.hasOwn(appMediaCapabilities, tool);

type Ports = {
  profile: string;
  // Only the generator can attest which outputs belong to a run. Never resolve a tool-supplied filename.
  readGeneratedMedia?: (request: { appId: string; runId: string; ref: string; signal: AbortSignal }) => Promise<Uint8Array | undefined>;
  trackSourceWork: <T>(id: string, run: () => Promise<T>) => Promise<T>;
  readApp: (id: string) => Promise<{ id: string; name: string; facesError?: unknown }>;
};
type Context = { runId: string; appId: string | undefined; files: ChatFile[] | undefined; signal: AbortSignal };

/** The Media screen's own library and checks, so both act on the same files. */
export function bindAppMediaTools({ profile, trackSourceWork, readApp, readGeneratedMedia }: Ports) {
  function chosen(args: Record<string, unknown>, current: string | undefined) {
    const chosenId = args.appId ?? current;
    if (typeof chosenId !== 'string') throw new BadRequest('Choose an app. Pass appId from apps.list.');
    return chosenId;
  }

  async function inLibrary<T>(appIdValue: string, run: (library: Awaited<ReturnType<typeof readyAppMedia>>) => Promise<T>) {
    try {
      return await trackSourceWork(appIdValue, async () => run(await readyAppMedia(profile, appIdValue, readApp)));
    } catch (error) {
      if (error instanceof AppMediaMissing || error instanceof AppMediaConflict) throw new BadRequest(error.message);
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new BadRequest('App not found. Choose an app ID from apps.list.');
      throw error;
    }
  }

  async function generated(target: string, ref: unknown, { appId, runId, signal }: Context) {
    if (!appId || appId !== target) throw new BadRequest('Save generated files only in the selected app.');
    const bytes = typeof ref === 'string' && ref && await readGeneratedMedia?.({ appId, runId, ref, signal });
    if (!bytes) throw new BadRequest('No matching generated file is available for this run. Tell the owner it was not saved and suggest uploading it in Media.');
    return bytes;
  }

  async function upload(target: string, name: string, value: unknown, context: Context) {
    // Base64 is the one form the shared asset reader takes as bare text.
    const given = value as { base64?: unknown; generated?: unknown };
    const bytes = given?.generated !== undefined && Object.keys(given).length === 1
      ? await generated(target, given.generated, context)
      : await assetSource(name, typeof given.base64 === 'string' ? given.base64 : value, context);
    return { filename: name, dataBase64: Buffer.from(bytes).toString('base64') };
  }

  async function run(tool: AppMediaTool, args: Record<string, unknown>, context: Context) {
    const target = chosen(args, context.appId);
    if (tool === 'app_media.list') return inLibrary(target, async library => ({ appId: target, files: await library.list() }));
    const name = String(tool === 'app_media.upload' ? args.filename : args.id);
    if (tool === 'app_media.upload' || tool === 'app_media.replace') {
      // Read the source before taking the library, so a slow download does not hold up removing the app.
      const file = await upload(target, name, args.source, context);
      context.signal.throwIfAborted();
      return inLibrary(target, library => library.write(tool === 'app_media.upload'
        ? { operation: 'upload', upload: file, patch: args.metadata }
        : { operation: 'replace', id: name, upload: file }));
    }
    if (tool === 'app_media.delete') return inLibrary(target, library => library.write({ operation: 'delete', id: name }));
    const version = args.expectedVersion === undefined ? {} : { expectedVersion: args.expectedVersion };
    return inLibrary(target, library => library.write({ operation: 'update', id: name, patch: { ...args.metadata as object, ...version } }));
  }

  /** The delete card names the exact bytes, so a file replaced while the card is open needs a new review. */
  async function removalCard(args: Record<string, unknown>, current: string | undefined) {
    const target = chosen(args, current);
    const app = await readApp(target).catch(() => undefined);
    if (!app) return;
    const file = (await inLibrary(target, library => library.list())).find(row => row.id === args.id);
    if (!file) return;
    return { title: `Delete ${file.id} from ${app.name} · ${app.id.slice(0, 8)}?`, danger: true,
      description: 'This permanently removes the file from the app’s Media library. It does not go to Trash.',
      details: [{ label: 'File', value: file.id }, { label: 'App', value: app.name },
        { label: 'Size', value: `${file.byteSize} bytes` }, { label: 'Version', value: String(file.sha256).slice(0, 12) }] };
  }

  return { run, removalCard };
}
