import { describe, expect, it } from 'vitest';
import { isEditableSourcePath, isExpoProjectPath } from '../src/shared/contracts.ts';

// Owner 2026-12-16: Expo decides what an Expo project contains. The AI may write the app's own app.json, package.json,
// entry, expo-router routes and text assets. Paths still stay inside the app (no .., no absolute, no Windows names).
describe('Expo project files the AI may write', () => {
  const faces = ['mobile/app.json', 'mobile/package.json', 'mobile/index.js', 'mobile/babel.config.js', 'mobile/app/_layout.tsx',
    'mobile/app/(tabs)/index.tsx', 'mobile/app/(tabs)/[id].tsx', 'mobile/app/[...slug].tsx', 'mobile/app/+not-found.tsx',
    'mobile/app/+html.tsx', 'mobile/assets/icon.svg', 'mobile/assets/data/words.json'];
  const src = ['app.json', 'package.json', 'index.js', 'app/_layout.tsx', 'app/(tabs)/settings.tsx', 'assets/splash.svg'];

  it.each(faces)('accepts %s in a Both or Mobile app', path => {
    expect(isEditableSourcePath(path)).toBe(true);
    expect(isExpoProjectPath(path, 'faces')).toBe(true);
  });

  it.each(src)('accepts %s in a single-face Mobile app', path => {
    expect(isEditableSourcePath(path)).toBe(true);
    expect(isExpoProjectPath(path, 'src')).toBe(true);
  });

  it.each(['../app.json', '/app.json', 'mobile/../app.json', 'mobile/app/../../x.tsx', 'mobile/app/./x.tsx', 'mobile/assets/con.svg',
    'mobile/node_modules/x/index.js', 'mobile/metro.config.js', 'mobile/.env', 'mobile/app/.hidden.tsx'])('refuses %s', path => {
    expect(isEditableSourcePath(path)).toBe(false);
  });

  it('accepts an SVG next to the app code', () => {
    expect(isEditableSourcePath('mobile/src/assets/logo.svg')).toBe(true);
  });

  it('keeps a web-only app from treating root app.json as its own', () => {
    expect(isExpoProjectPath('mobile/app.json', 'src')).toBe(false);
    expect(isExpoProjectPath('app.json', 'faces')).toBe(false);
  });
});
