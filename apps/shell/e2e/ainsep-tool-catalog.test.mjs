import assert from 'node:assert/strict';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { mock, test } from 'node:test';
import * as catalogs from '@jini-ai/registry/tool-catalog-builder';

const TOOL_COUNT = 300;
const PAGE_SIZE = 70;
const LONG_DESCRIPTION = 2_400;
const tools = Array.from({ length: TOOL_COUNT }, (_, index) => ({
  name: `catalog_fixture_${String(index).padStart(3, '0')}`,
  description: `Fixture catalog tool ${index}. ${index % 25 === 0 ? 'd'.repeat(LONG_DESCRIPTION) : 'Brief description.'} [end ${index}]`,
  inputSchema: { type: 'object', properties: {} },
  annotations: { readOnlyHint: true },
}));

// Record every catalog source list before Jini indexes it, the same way
// ai-tool-coverage observes the assembled run catalog.
const assembled = [];
mock.module('@jini-ai/registry/tool-catalog-builder', { namedExports: {
  ...catalogs,
  buildToolCatalogQuery(required, options) {
    assembled.push(required.source.list());
    return catalogs.buildToolCatalogQuery(required, options);
  },
} });

test('a 300-tool MCP catalog reaches the assistant whole, and the allow-list filters it after discovery',
  { timeout: 120_000 }, async t => {
    const { actionFixture } = await import('./action-fixture.mjs');
    const { browserGate, loadAinsepTools } = await import('../server/ainsep-tools.ts');
    const f = await actionFixture(t, { sandbox: true });
    const browser = join(f.isolated.home, '.local/share/ainsep');
    await mkdir(browser, { recursive: true });
    const entry = join(browser, 'companion.mjs');
    await copyFile(new URL('./fixtures/ainsep-bridge-companion.mjs', import.meta.url), entry);
    await writeFile(join(browser, 'catalog.json'), JSON.stringify({ chrome: tools, firefox: tools, pageSize: PAGE_SIZE }));
    await writeFile(join(browser, 'companion.json'), JSON.stringify({ schema: 1, node: process.execPath, entry }));

    const { guidance } = await loadAinsepTools();
    assert.match(guidance, /open the video in the connected browser and inspect its frames/);

    assembled.length = 0;
    const { results: [search] } = await f.turn([{ toolId: 'search_tools', input: { query: 'Fixture catalog tool' }, mcp: true }]);
    assert.ok(!search.isError, JSON.stringify(search));

    const discovered = assembled.find(rows => rows.length === TOOL_COUNT
      && rows.every(row => row.id.startsWith('ainsep.catalog_fixture_')));
    assert.ok(discovered, 'Discovery did not assemble all 300 browser tools; catalog sizes: '
      + assembled.map(rows => rows.length).join(', '));
    assert.deepEqual(discovered.map(row => row.id).sort(), tools.map(tool => 'ainsep.' + tool.name).sort());
    for (const [index, tool] of tools.entries()) {
      const row = discovered.find(candidate => candidate.id === 'ainsep.' + tool.name);
      assert.equal(row.description.split('\n', 1)[0], `AINSEP ${tool.name}. ${tool.description}`, tool.name + ' companion description changed');
      assert.match(row.description, /\nUse when: .*\nDon't use when: .*\nArguments: .*\nReturns: .*\nSide effects: .*\nFails when: .*\nKeywords: .*$/);
      if (index % 25 === 0) assert.ok(row.description.length > 2_000, tool.name + ' long description was truncated');
    }

    const allowListed = assembled.filter(rows => rows.some(row => row.id === browserGate.read));
    assert.ok(allowListed.length, 'The assistant tool catalog was never assembled');
    for (const rows of allowListed) {
      const ids = new Set(rows.map(row => row.id));
      assert.ok(ids.has(browserGate.action), 'The browser action gate must stay allow-listed');
      assert.deepEqual([...ids].filter(id => id.startsWith('ainsep.')), [],
        'The allow-list must filter the discovered browser tools, not cap discovery');
    }
  });
