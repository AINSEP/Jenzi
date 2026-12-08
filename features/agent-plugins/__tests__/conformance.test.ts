import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const featuresDir = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const forbidden = [/^electron$/, /^@jenzi\/shell/, /^@jenzi\/server/, /^@jenzi\/desktop/, /^@difm\//, /^\.\.\/\.\.\/(apps|bridges)\//];

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    if (name === 'node_modules' || name === '__tests__') return [];
    return statSync(path).isDirectory() ? sources(path) : /\.(ts|tsx|mjs)$/.test(name) ? [path] : [];
  });
}
const specifiers = (file: string) => [...readFileSync(file, 'utf8').matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map(match => match[1]!);

describe('features/* conformance', () => {
  const packages = readdirSync(featuresDir).filter(name => statSync(join(featuresDir, name)).isDirectory() && name !== 'node_modules' && existsSync(join(featuresDir, name, 'package.json')));
  it('has at least the agent-plugins feature', () => expect(packages).toContain('agent-plugins'));
  for (const name of packages) {
    const root = join(featuresDir, name);
    const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { name: string; exports?: Record<string, unknown> };
    const others = packages.filter(other => other !== name).map(other => `@jenzi/${other}`);
    it(`${manifest.name} imports no other feature, no app and no Electron`, () => {
      const bad = sources(join(root, 'src')).flatMap(file => specifiers(file)
        .filter(spec => forbidden.some(rule => rule.test(spec)) || others.some(other => spec === other || spec.startsWith(other + '/')) || /^\.\.\/\.\.\/\.\.\//.test(spec)
          || (spec.startsWith('.') && relative(root, resolve(dirname(file), spec)).startsWith('..')))
        .map(spec => `${relative(root, file)} imports ${spec}`));
      expect(bad).toEqual([]);
    });
    it(`${manifest.name} has one public index and at most five subpaths`, () => {
      const subpaths = Object.keys(manifest.exports ?? {});
      expect(subpaths).toContain('.');
      expect(subpaths.length).toBeLessThanOrEqual(5);
    });
  }
});
