import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyDockIcon } from '@jini-ai/desktop-host/electron/windows';

export const desktopName = 'Jenzi';
export const desktopIconPath = fileURLToPath(new URL('./brand/jenzi-macos-black-1024.png', import.meta.url));
const bundleIcon = fileURLToPath(new URL('./brand/Jenzi-black.icns', import.meta.url));
const speechUsage = 'Jenzi uses speech recognition to turn your voice into text.';
const bundleName = desktopName + '.app';
const bundleCache = fileURLToPath(new URL('../../.jenzi-desktop-data/electron/', import.meta.url));

/** What to show in a window when Jenzi cannot start; other failures stay in the console. @param {unknown} error */
export function startFailureNotice(error) {
  if (!(error instanceof Error) || !('code' in error) || error.code !== 'JENZI_SHELL_PORT_IN_USE') return undefined;
  return 'Another program is using the port Jenzi needs, often a second copy of Jenzi. '
    + `Quit it, then open Jenzi again.\n\n${error.message}`;
}

/** @param {{dock: import('electron').App['dock']}} options */
export function applyDesktopDockIcon({ dock }) {
  applyDockIcon({ dock, iconPath: desktopIconPath, reportFailure: ({ error }) => {
    console.warn('Jenzi desktop could not set the Dock icon:', error);
  } });
}

/** Prepare a dev-only copy. macOS reads the Dock label from the bundle, not app.setName().
 * @param {{executable: string, version: string, cache?: string}} options */
export function prepareDesktopBundle({ executable, version, cache = bundleCache }) {
  const source = join(dirname(executable), '../..');
  if (basename(source) === bundleName) return executable;
  const bundleHash = createHash('sha256').update(readFileSync(bundleIcon)).update(speechUsage).digest('hex').slice(0, 16);
  const directory = join(cache, `${version}-${process.arch}-${bundleHash}`);
  const bundle = join(directory, bundleName);
  const executablePath = join('Contents/MacOS', basename(executable));
  const brandedExecutable = join(bundle, executablePath);
  if (existsSync(brandedExecutable)) return brandedExecutable;

  mkdirSync(directory, { recursive: true });
  const staging = mkdtempSync(join(directory, '.copy-'));
  try {
    const copy = join(staging, bundleName);
    execFileSync('/usr/bin/ditto', [source, copy]);
    const plist = join(copy, 'Contents/Info.plist');
    copyFileSync(bundleIcon, join(copy, 'Contents/Resources', basename(bundleIcon)));
    for (const [key, value] of Object.entries({
      CFBundleName: desktopName,
      CFBundleDisplayName: desktopName,
      CFBundleIconFile: basename(bundleIcon),
      CFBundleIdentifier: 'app.jenzi.desktop.dev',
    })) {
      execFileSync('/usr/bin/plutil', ['-replace', key, '-string', value, plist]);
    }
    const key = 'NSSpeechRecognitionUsageDescription';
    const exists = spawnSync('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', plist], { stdio: 'ignore' });
    execFileSync('/usr/bin/plutil', [exists.status === 0 ? '-replace' : '-insert', key, '-string', speechUsage, plist]);
    // Editing the plist invalidates an existing signature. Only the outer bundle changed.
    if (spawnSync('/usr/bin/codesign', ['--display', source], { stdio: 'ignore' }).status === 0) {
      execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', '--preserve-metadata=entitlements,flags,runtime', copy]);
    }
    try { renameSync(copy, bundle); }
    catch (error) {
      // A simultaneous launch may have published the same complete bundle first.
      if (!existsSync(brandedExecutable)) throw error;
    }
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
  return brandedExecutable;
}
