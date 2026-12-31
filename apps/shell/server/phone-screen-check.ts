import type { Files } from '../src/shared/contracts.ts';

const destination = /(?:\bhref\s*=\s*\{?|\b(?:router|navigation)\.(?:push|navigate|replace)\s*\(|\bsetScreen\s*\()\s*['"]\/?([\w/-]+)['"]/g;
const navigation = /<(?:Link|Redirect|BackButton|CloseButton|Tabs|Drawer|TabBar|BottomNavigation)\b|\b(?:router|navigation)\.(?:push|navigate|replace|back|goBack|pop|dismiss|reset)\b|\bsetScreen\s*\(|\bonPress\s*=\s*\{\s*(?:onBack|goBack|onClose|onDismiss)\b/;

function phoneRoute(relative: string) {
  const name = relative.replace(/\.[jt]sx?$/, '');
  if (name.startsWith('app/')) {
    return name.slice(4).replace(/\([\w-]+\)\//g, '').replace(/(^|\/)index$/, '');
  }
  if (name === 'src/App') return '';
  return /^src\/(?:screens\/)?([\w-]+)$/.exec(name)?.[1]?.replace(/Screen$/, '');
}

// Follow literal phone destinations from the entry only. A screen file alone does not imply a user can open it.
function phoneRoutes(files: Files, root: string) {
  const routes = new Map<string, string>();
  for (const path of Object.keys(files)) {
    if (!path.startsWith(root)) continue;
    const route = phoneRoute(path.slice(root.length));
    if (route !== undefined) routes.set(route, path);
  }
  return routes;
}

function checkFace(files: Files, root: string) {
  const routes = phoneRoutes(files, root);
  const layout = routes.get('_layout');
  if (layout && navigation.test(files[layout]!)) return [];
  const warnings: string[] = [];
  const reached = new Set(['']);
  for (const route of reached) {
    const path = routes.get(route);
    if (!path) continue;
    const text = files[path]!;
    for (const match of text.matchAll(destination)) reached.add(match[1]!);
    if (route && !navigation.test(text)) {
      warnings.push(path + ':1 warning screen-navigation Check that this phone screen offers Back, Close or navigation.');
    }
  }
  return warnings;
}

export function phoneScreenWarnings(files: Files, expo: boolean) {
  const roots = expo ? [''] : ['mobile/', 'apps/mobile/'];
  return roots.flatMap(root => checkFace(files, root)).slice(0, 10);
}
