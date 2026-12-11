import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

// Moved from features/preview: a feature package may not read apps/shell (boundaries check).
describe('the shell’s linked board rule', () => {
  it('keeps the board rule pointed at the Both starter’s core', async () => {
    const preview = await readFile(new URL('../server/composition/slices/preview.ts', import.meta.url), 'utf8');
    expect(preview).toContain('examples/linked-task-list/core/logic.ts');
  });
});
