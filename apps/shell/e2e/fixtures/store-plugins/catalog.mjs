import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createJiniAgentPluginStore } from '@jenzi/agent-plugins';

export const pins = JSON.parse(await readFile(new URL('./pins.json', import.meta.url), 'utf8'));

/** Give the existing single-digest loader an unambiguous workspace per pin. */
export async function installBundles(root) {
  const installations = new Map();
  const inventory = [];
  for (const [id, versions] of Object.entries(pins)) {
    for (const [version, digest] of Object.entries(versions)) {
      const store = await createJiniAgentPluginStore({ root: join(root, digest), workspaceId: 'store-fixtures', productName: 'Jenzi' });
      await store.installFolder(fileURLToPath(new URL('./' + id + '/' + version + '/', import.meta.url)));
      const [row, other] = await store.list();
      if (other || row.pluginId !== id || row.version !== version || row.archiveDigest !== digest ||
          !row.enabled || row.mcpServerIds.length || row.files.some(file => file.endsWith('mcp.json'))) {
        throw new Error('Unexpected fixture installation.');
      }
      inventory.push(row);
      installations.set(digest, { store, skill: row.skills[0].name });
    }
  }
  async function load({ store: id }, version) {
    const digest = pins[id]?.[version];
    const { store, skill } = installations.get(digest);
    const [row] = await store.list();
    if (row.archiveDigest !== digest || row.pluginId !== id || row.version !== version) throw new Error('Plugin pin changed.');
    if (!row.enabled) await store.setEnabled(id, true, 'owner');
    const result = await store.readSkill({ id, skill }, { isEnabled: async () => false });
    return { digest, version, guidance: result.guidance };
  }
  return { load, inventory, installed: digest => installations.get(digest).store.list() };
}
