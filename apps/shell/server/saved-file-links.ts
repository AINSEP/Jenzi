import { randomUUID } from 'node:crypto';

type ReplyWorkspace = {
  snapshot: { files: object; assets?: object };
  savedFiles?: Map<string, string>;
};

// A reply can save several batches. Keep earlier links valid when the same path is saved again.
export function savedFileLinks(workspace: ReplyWorkspace, changed: string[]) {
  const files = workspace.savedFiles ??= new Map<string, string>();
  const { snapshot } = workspace;
  return changed.flatMap(path => {
    if (!Object.hasOwn(snapshot.files, path) && !Object.hasOwn(snapshot.assets ?? {}, path)) return [];
    const fileId = files.get(path) ?? randomUUID();
    files.set(path, fileId);
    return [{ path, href: '#run-file/' + fileId }];
  });
}
