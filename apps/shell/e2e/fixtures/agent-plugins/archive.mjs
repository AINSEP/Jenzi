import { createRequire } from 'node:module';

const require = createRequire(new URL('../../../../../features/agent-plugins/package.json', import.meta.url));
const JSZip = require('jszip');

export async function pluginArchive(name, { large = false, padding = 0, symlink = false, escape = false, reference = false, mcpServers } = {}) {
  const zip = new JSZip();
  zip.file('plugin.json', JSON.stringify({
    $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json', name, version: '1.0.0',
  }));
  if (mcpServers) zip.file('mcp.json', JSON.stringify({
    $schema: 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json', mcpServers,
  }));
  zip.file(`skills/${name}/SKILL.md`, `---\nname: ${name}\ndescription: A local test skill.\n---\n\n# Test skill\n`);
  if (reference) zip.file(`skills/${name}/references/example.md`, '# Supporting example\n');
  if (large) zip.file('LICENSE', 'x'.repeat(33 * 1024 * 1024));
  if (padding) zip.file('NOTICE', 'x'.repeat(padding));
  if (symlink) zip.file('skills/link', 'outside-marker', { unixPermissions: 0o120777 });
  if (escape) zip.file('../outside.txt', 'outside-marker');
  return zip.generateAsync({ type: 'nodebuffer', platform: 'UNIX' });
}
