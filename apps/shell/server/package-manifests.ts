import { ToolInputError } from '@jini-ai/core';
import type { Files } from '../src/shared/contracts.ts';

/** Only change reviewed direct pins. Preserve unrelated fields, scripts and
 * dependencies, including explicit Expo project metadata. */
export function manifestPatch(files: Files, edits: Record<string, string | undefined>, mobile: boolean, missingOnly = false): Files {
  const patch: Files = {};
  const paths = mobile ? ['package.json', 'mobile/package.json'] : ['package.json'];
  for (const path of paths) {
    const original = files[path];
    if (original === undefined) continue;
    const invalid = () => new ToolInputError({ message: 'Check the manifest and dependencies in ' + path + ' before changing packages.' });
    let manifest;
    try { manifest = JSON.parse(original); } catch { throw invalid(); }
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw invalid();
    const current = manifest.dependencies;
    if (current !== undefined && (!current || typeof current !== 'object' || Array.isArray(current))) throw invalid();
    const dependencies = { ...current };
    let changed = false;
    for (const [name, version] of Object.entries(edits)) {
      if (missingOnly && Object.hasOwn(dependencies, name)) continue;
      if (version === undefined) {
        if (!Object.hasOwn(dependencies, name)) continue;
        delete dependencies[name];
      } else {
        if (dependencies[name] === version) continue;
        dependencies[name] = version;
      }
      changed = true;
    }
    if (changed) {
      if (Object.keys(dependencies).length) manifest.dependencies = dependencies;
      else delete manifest.dependencies;
      patch[path] = JSON.stringify(manifest, null, 2) + '\n';
    }
  }
  return patch;
}
