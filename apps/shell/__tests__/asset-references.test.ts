import { describe, expect, it } from 'vitest';
import { importedOmission } from '../server/asset-references.ts';

const check = (files: Record<string, string>, ...omitted: string[]) => importedOmission(files, new Set(omitted),
  new Set(Object.keys(files).filter(path => !omitted.includes(path))));

describe('export dependency check', () => {
  it('follows a .js import from TypeScript to the omitted TypeScript file', async () => {
    const files = { 'src/main.ts': "import './config.js';", 'src/config.ts': 'export {};' };
    expect(await check(files, 'src/config.ts')).toBe('src/config.ts');
    expect(await check({ ...files, 'src/config.js': 'export {};' }, 'src/config.ts')).toBeUndefined();
  });

  it('tries an index file before a style sheet of the same name, as Vite does', async () => {
    const files = { 'src/main.ts': "import './x';", 'src/x.css': '', 'src/x/index.ts': 'export {};' };
    expect(await check(files, 'src/x/index.ts')).toBe('src/x/index.ts');
    expect(await check(files, 'src/x.css')).toBeUndefined();
  });

  it('counts a platform file for a phone app and not for a web app', async () => {
    const source = { 'theme.ts': 'export default 1;', 'theme.ios.ts': 'export default 2;' };
    const phone = { ...source, 'app.json': '{}', 'App.tsx': "import theme from './theme'; export default theme;" };
    const web = { ...source, 'index.html': '<script type="module" src="/main.ts"></script>', 'main.ts': "import theme from './theme'; console.log(theme);" };
    expect(await check(phone, 'theme.ios.ts')).toBe('theme.ios.ts');
    expect(await check(web, 'theme.ios.ts')).toBeUndefined();
  });
});
