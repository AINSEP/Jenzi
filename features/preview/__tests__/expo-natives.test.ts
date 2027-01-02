import { chmod, mkdir, mkdtemp, readdir, readlink, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { cloneExpoCopy, removeNativeLibraries } from '../src/server/expo-natives.ts';

// Real paths from an Expo SDK 58 install, plus the look-alikes that must stay.
const native = [
  'react-native-skia-android/libs/arm64-v8a/libskia.a',
  'react-native-skia-apple-ios/libs/libskia.xcframework/ios-arm64_arm64e/libskia.a',
  'react-native-skia-apple-ios/libs/libskia.xcframework/Info.plist',
  'expo-camera/prebuilds/spm-deps/ZXingObjC/release/ZXingObjC.xcframework/ios-arm64/ZXingObjC.framework/ZXingObjC',
  'expo-modules-core/prebuilds/output/debug/xcframeworks/ExpoModulesCore.tar.gz',
  'expo-sqlite/local-maven-repo/host/exp/exponent/expo.modules.sqlite/58.0.20/expo.modules.sqlite-58.0.20.aar',
  'expo-sqlite/android/vec/x86_64/vec.so',
  'some-library/android/src/main/jniLibs/x86/libfoo.so',
  'some-library/libs/x86_64/libfoo.so',
];
const kept = [
  'hermes-compiler/hermesc/osx-bin/hermesc', 'hermes-compiler/hermesc/win64-bin/icudt64.dll',
  'lightningcss-linux-x64-gnu/lightningcss.linux-x64-gnu.node',
  'react-native-worklets/plugin-oxc/worklets-oxc-plugin.darwin-arm64.node',
  '@img/sharp-libvips-linux-x64/lib/libvips-cpp.so', 'host-tool/linux/x86_64/libtool.so',
  'expo-mcp/assets/ios-automation-driver/Runner.app/Frameworks/Testing.framework/Testing',
  'canvaskit-wasm/bin/full/canvaskit.wasm', 'expo-camera/app.plugin.js', 'expo-camera/package.json',
  'expo-camera/build/index.d.ts', 'expo-camera/android/build.gradle', '@expo/vector-icons/fonts/Ionicons.ttf',
  '@react-native/debugger-frontend/dist/third-party/front_end/data.tar.gz', 'some-library/assets/photo.png',
  'some-library/src/android/so.ts',
];

it('removes prebuilt iOS and Android code by file kind, and nothing a preview or this computer runs', async () => {
  const root = await mkdtemp(join(tmpdir(), 'jenzi-natives-'));
  try {
    const modules = join(root, 'node_modules');
    for (const path of [...native, ...kept]) {
      await mkdir(dirname(join(modules, path)), { recursive: true });
      await writeFile(join(modules, path), '');
    }
    const outside = join(root, 'outside');
    await mkdir(outside);
    await writeFile(join(outside, 'libkeep.a'), '');
    await symlink(outside, join(modules, 'linked-package'), 'dir');
    await symlink(join(outside, 'libkeep.a'), join(modules, 'linked.a'));
    const filesIn = async (dir: string) => (await readdir(dir, { recursive: true, withFileTypes: true }))
      .filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name).slice(dir.length + 1).replaceAll('\\', '/')).sort();
    await chmod(join(modules, 'hermes-compiler/hermesc/osx-bin/hermesc'), 0o755);
    const clone = join(root, 'clone');
    await cloneExpoCopy(modules, clone, new AbortController().signal);
    expect(await filesIn(clone)).toEqual([...kept].sort());
    expect((await stat(join(clone, 'hermes-compiler/hermesc/osx-bin/hermesc'))).mode & 0o777).toBe(0o755);
    expect(await readlink(join(clone, 'linked-package'))).toBe(outside);
    await removeNativeLibraries(modules, new AbortController().signal);
    expect(await filesIn(modules)).toEqual([...kept].sort());
    expect(await readdir(outside)).toEqual(['libkeep.a']);
  } finally { await rm(root, { recursive: true, force: true }); }
});
