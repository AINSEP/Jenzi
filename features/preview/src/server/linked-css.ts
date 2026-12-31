import { posix } from 'node:path';
import postcss from 'postcss';
import valueParser from 'postcss-value-parser';

type ReferenceKind = 'import' | 'url';

function urlTarget(node: valueParser.FunctionNode) {
  const parts = node.nodes.filter(part => part.type !== 'space' && part.type !== 'comment');
  if (parts.length === 1 && parts[0]?.type === 'string') return parts[0].value;
  return valueParser.stringify(parts);
}

function references(source: string, visit: (kind: ReferenceKind, value: string) => void) {
  postcss.parse(source).walk(node => {
    if (node.type !== 'atrule' && node.type !== 'decl') return;
    // Keep quoted URL contents intact while skipping disabled stylesheet rules.
    const parsed = valueParser(node.type === 'decl' ? node.value : node.params);
    if (node.type === 'atrule' && node.name.toLowerCase() === 'import') {
      const first = parsed.nodes.find(part => part.type !== 'space' && part.type !== 'comment');
      if (first?.type === 'string' || first?.type === 'word') visit('import', first.value);
    }
    parsed.walk(part => {
      if ('unclosed' in part && part.unclosed) throw new Error('Incomplete CSS value');
      if (part.type === 'function' && part.value.toLowerCase() === 'url') visit('url', urlTarget(part));
    });
  });
}

export const linkedAssetRoot = /^(?:(?:apps\/)?(?:web|mobile)\/)?assets(?=\/)/;

function linkedPackageStylesheet(kind: ReferenceKind, path: string) {
  // Bare package imports resolve through node_modules. Parent segments are local paths.
  return kind === 'import' && !path.startsWith('.') && !path.split('/').includes('..');
}

function linkedCssTarget(files: Readonly<Record<string, string>>, source: string, kind: ReferenceKind, target: string) {
  let path: string;
  try { path = decodeURIComponent(target.split(/[?#]/)[0]!); }
  catch { return false; }
  if (/[\\\u0000]/.test(path) || /^[a-z][\w+.-]*:/i.test(path)) return false;
  if (path.startsWith('/')) {
    // Vite stages saved assets under the export's public root.
    const asset = path.slice(1);
    return linkedAssetRoot.test(asset) && posix.normalize(asset) === asset && Object.hasOwn(files, asset);
  }
  const local = posix.normalize(posix.join(posix.dirname(source), path));
  if (/^\.\.(?:\/|$)/.test(local)) return false;
  return Object.hasOwn(files, local) || linkedPackageStylesheet(kind, path);
}

/** The first local stylesheet reference that cannot be resolved inside the app. */
export function linkedCssEscape(files: Readonly<Record<string, string>>): string | undefined {
  for (const [path, source] of Object.entries(files)) {
    if (!path.endsWith('.css')) continue;
    let refused: string | undefined;
    try {
      references(source, (kind, value) => {
        const target = value.trim();
        if (!target || /^(?:https?:|data:|#)/i.test(target)) return;
        if (!linkedCssTarget(files, path, kind, target)) refused ??= target;
      });
    } catch {
      return path;
    }
    if (refused) return refused;
  }
}
