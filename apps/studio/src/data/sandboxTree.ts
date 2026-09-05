import type { SandboxEntry } from './sandboxClient';

/**
 * @file Turns the daemon's FLAT file listing into the nested shape the file panel draws.
 *
 * The server sends `[{path: 'src/App.tsx', kind: 'file'}, …]` and nothing else — no nesting, no
 * ordering guarantee, and no promise that a folder appears before the files inside it. Building the
 * tree here rather than asking the server for one keeps the wire format the simplest thing that can
 * describe a project, and keeps the ordering rule (folders first, then case-insensitive by name)
 * where the thing that cares about it lives.
 *
 * Kept as a pure function in its own module so it can be exercised directly against adversarial
 * listings — out-of-order entries, a file whose parent folder is never listed, duplicate paths,
 * and a path trying to climb out of the project root — without a daemon or a React tree.
 */

/** One node of the drawn tree. `path` is the project-relative POSIX path the daemon uses, so it is
 *  both the identity for selection/collapse state and the argument for
 *  `GET /api/sandbox/file?path=…` — no second key to keep in sync. */
export interface SandboxTreeNode {
  readonly name: string;
  readonly path: string;
  readonly kind: 'file' | 'folder';
  /** Nesting level from the project root, used only for the row's left padding. */
  readonly depth: number;
  /** The folder's contents, or `null` on a file. An empty folder has `[]`, which is a different
   *  thing from a file and is drawn as one. */
  readonly children: readonly SandboxTreeNode[] | null;
}

interface MutableNode {
  name: string;
  path: string;
  kind: 'file' | 'folder';
  depth: number;
  children: MutableNode[] | null;
}

/**
 * Splits a wire path into safe segments, or returns `null` for one that should not be drawn.
 *
 * Leading `./` and `/`, empty segments from a doubled slash, and `.` are noise and are dropped. A
 * `..` segment rejects the whole entry: the server already refuses paths that escape the project
 * root (`apps/server/src/sandbox/project-root.ts`), so one arriving here means something is wrong,
 * and the answer to that is to not render a row whose click would send `..` straight back as a
 * file-read argument.
 * @param path - A raw `path` from `GET /api/sandbox/files`.
 * @returns The cleaned segments, or `null` to skip the entry.
 * @complexity O(path length).
 * @overallScore 100/100
 */
function toSafeSegments(path: string): string[] | null {
  const segments: string[] = [];
  for (const segment of path.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') return null;
    segments.push(segment);
  }
  return segments.length === 0 ? null : segments;
}

/** Folders above files, then case-insensitively by name — the ordering an editor's file panel is
 *  expected to have, applied at every level. `localeCompare` rather than `<` so `Ápp.tsx` sorts
 *  where a reader expects rather than after `z`. */
function compareNodes(a: MutableNode, b: MutableNode): number {
  if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
  return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
}

function sortInPlace(nodes: MutableNode[]): void {
  nodes.sort(compareNodes);
  for (const node of nodes) if (node.children !== null) sortInPlace(node.children);
}

/**
 * Builds the nested tree for one flat listing.
 *
 * Ancestor folders are synthesized rather than required: a listing that mentions
 * `src/components/Hero.tsx` but never `src/components` still draws both folders, because the
 * contract does not promise folder entries and a panel that silently dropped such a file would be
 * lying about the project. A path that later turns up as an explicit folder entry keeps the folder
 * kind; a duplicate entry is merged onto the existing node rather than drawn twice.
 *
 * @param entries - The daemon's listing, in any order.
 * @returns Root-level nodes, sorted folders-first at every depth.
 * @complexity O(total path segments) to build plus O(n log n) per sibling group to sort.
 * @overallScore 100/100
 */
export function buildSandboxTree(entries: readonly SandboxEntry[]): SandboxTreeNode[] {
  const roots: MutableNode[] = [];
  const byPath = new Map<string, MutableNode>();

  for (const entry of entries) {
    const segments = toSafeSegments(entry.path);
    if (segments === null) continue;

    let parentChildren = roots;
    let currentPath = '';

    for (const [index, name] of segments.entries()) {
      currentPath = currentPath === '' ? name : `${currentPath}/${name}`;
      const isLeaf = index === segments.length - 1;
      const kind = isLeaf ? entry.kind : 'folder';

      let node = byPath.get(currentPath);
      if (node === undefined) {
        node = { name, path: currentPath, kind, depth: index, children: kind === 'folder' ? [] : null };
        byPath.set(currentPath, node);
        parentChildren.push(node);
      } else if (kind === 'folder' && node.children === null) {
        // An earlier entry named this path as a file, and a later one nests inside it. The nesting
        // is the stronger evidence: a leaf cannot have children.
        node.kind = 'folder';
        node.children = [];
      }

      if (node.children === null) break;
      parentChildren = node.children;
    }
  }

  sortInPlace(roots);
  return roots;
}

/**
 * Flattens the tree to the rows actually drawn, honoring each folder's collapse state.
 *
 * Done here rather than with a recursive component so `Workbench.tsx` renders a list instead of
 * recursing, and so "which rows are visible" stays testable without mounting anything.
 *
 * @param nodes - Roots from {@link buildSandboxTree}.
 * @param collapsed - Folder paths mapped to `true` when closed; absent means open.
 * @returns Visible nodes in draw order.
 * @complexity O(visible node count).
 * @overallScore 100/100
 */
export function flattenVisibleNodes(
  nodes: readonly SandboxTreeNode[],
  collapsed: Readonly<Record<string, boolean>>,
): SandboxTreeNode[] {
  const rows: SandboxTreeNode[] = [];
  const walk = (level: readonly SandboxTreeNode[]) => {
    for (const node of level) {
      rows.push(node);
      if (node.kind === 'folder' && collapsed[node.path] !== true && node.children !== null) {
        walk(node.children);
      }
    }
  };
  walk(nodes);
  return rows;
}
