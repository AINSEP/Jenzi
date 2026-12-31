// jini-first: glue — admit Jenzi asset paths before Jini captures the workspace.
import { sharePathAlias } from '@jini-ai/devops/backup/site/share-file-policy';
import type { FileTreeProject } from '@jini-ai/vibecoding/node';

type AssetAdmission = {
  isAsset: (path: string) => boolean;
  isPortableAsset: (path: string) => boolean;
  isSource: (path: string) => boolean;
  reason: (path: string) => string | undefined;
  skipped: Map<string, { path: string; reason: string }>;
};

export function admitWorkspaceAssets(paths: string[], { isAsset, isPortableAsset, isSource, reason: pathReason, skipped }: AssetAdmission) {
  skipped.clear();
  const prefixes = new Map<string, string>();
  const spellings = (path: string) => {
    const segments = path.split('/');
    return segments.map((_segment, index) => segments.slice(0, index + 1).join('/'));
  };
  const claim = (spelling: string) => prefixes.set(sharePathAlias({ path: spelling }), spelling);
  // Existing source wins over an asset with an aliased directory name.
  for (const path of paths) if (!isAsset(path) && isSource(path)) spellings(path).forEach(claim);
  return paths.filter(path => {
    if (!isAsset(path)) return true;
    let reason = pathReason(path);
    // Leave malformed names in the listing for Jini to report without claiming their aliases.
    if (!reason && isPortableAsset(path)) {
      const parts = spellings(path);
      const collision = parts.find(spelling => {
        const existing = prefixes.get(sharePathAlias({ path: spelling }));
        return existing !== undefined && existing !== spelling;
      });
      if (collision) reason = 'The path conflicts with another filename or folder spelling.';
      else parts.forEach(claim);
    }
    if (reason) skipped.set(path, { path, reason });
    return !reason;
  });
}

export async function readSourceParts(project: FileTreeProject, revisionId: string, metadataOnly: (path: string) => boolean) {
  const manifest = await project.listRevisionFiles?.({ revisionId });
  if (!manifest) return project.readRevision({ revisionId });
  // Legacy text assets are also editable source. Only omit assets that need no text.
  const metadata = manifest.filter(({ path }) => metadataOnly(path));
  const omitted = new Set(metadata.map(file => file.path));
  const paths = manifest.map(file => file.path).filter(path => !omitted.has(path));
  const saved = await project.readRevision({ revisionId, paths });
  return { ...saved, binaries: [...saved.binaries, ...metadata] };
}
