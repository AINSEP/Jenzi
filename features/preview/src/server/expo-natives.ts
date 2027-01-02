// jini-first: glue — which files of an Expo copy only a native app build reads
import { constants } from 'node:fs';
import { copyFile, mkdir, readdir, readlink, rm, symlink } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Prebuilt code that Xcode or Gradle links into an app. Previews run JavaScript inside Expo Go, which brings its own,
 * and cloud builds install their own packages, so nothing reads these here. Decided by the kind of file, never by a
 * package's name. A .so counts only in an Android library folder: elsewhere it can belong to a tool this computer runs,
 * as do .node, .dll, .dylib and programs without an extension.
 */
const nativeLibrary = new RegExp([
  String.raw`\.(?:a|aar)$`,
  String.raw`\.xcframework(?:/|$)`,
  // Expo packs its own frameworks.
  String.raw`/xcframeworks/[^/]+\.tar\.gz$`,
  String.raw`/(?:android|jniLibs|armeabi-v7a|arm64-v8a)/(?:[^/]+/)*[^/]+\.so$`,
  String.raw`/(?:jni|libs?)/x86(?:_64)?/[^/]+\.so$`,
].join('|'));

/** `path` is relative to a node_modules folder, or longer. */
export const isNativeLibrary = (path: string) => nativeLibrary.test('/' + path.replaceAll('\\', '/'));

/** Removes them from one Expo copy. Links are left alone and never followed. Safe to repeat after an interruption. */
export async function removeNativeLibraries(modules: string, signal: AbortSignal) {
  async function visit(folder: string) {
    signal.throwIfAborted();
    for (const entry of await readdir(join(modules, folder), { withFileTypes: true })) {
      const path = folder ? folder + '/' + entry.name : entry.name;
      if (entry.isDirectory() && !path.endsWith('.xcframework')) await visit(path);
      else if ((entry.isDirectory() || entry.isFile()) && isNativeLibrary(path)) await rm(join(modules, path), { recursive: true, force: true });
    }
  }
  await visit('');
}

/**
 * Copies a finished Expo copy to work on, without its native libraries. It counts as unfinished: `.installed` stays
 * behind. Node's recursive cp takes fifteen times as long on these tens of thousands of small files, while a person waits.
 */
export async function cloneExpoCopy(source: string, target: string, signal: AbortSignal) {
  async function visit(folder: string) {
    signal.throwIfAborted();
    await mkdir(join(target, folder), { recursive: true });
    const entries = (await readdir(join(source, folder), { withFileTypes: true }))
      .map(entry => ({ entry, path: folder ? folder + '/' + entry.name : entry.name }))
      .filter(({ path }) => path !== '.installed' && !isNativeLibrary(path));
    await Promise.all(entries.map(async ({ entry, path }) => {
      if (entry.isSymbolicLink()) await symlink(await readlink(join(source, path)), join(target, path));
      else if (entry.isFile()) await copyFile(join(source, path), join(target, path), constants.COPYFILE_FICLONE);
    }));
    for (const { entry, path } of entries) if (entry.isDirectory()) await visit(path);
  }
  await visit('');
}
