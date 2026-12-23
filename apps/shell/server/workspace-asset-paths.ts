// jini-first: glue — admit Jenzi asset paths before Jini captures the workspace.
import { sharePathAlias } from '@jini-ai/devops/backup/site/share-file-policy';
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
