import { describe, expect, it } from 'vitest';
import { agentWriteBatchError, maxAgentBatchBytes, maxAgentBatchFiles } from '../server/write-batch';

describe('agent write_files batch size', () => {
  it('accepts a normal small save', () => {
    expect(agentWriteBatchError([{ path: 'core/a.ts', content: 'export const a = 1;' }])).toBeUndefined();
  });
  it('refuses one huge call, says to save in batches and keep one component per file', () => {
    const error = agentWriteBatchError([{ path: 'web/src/App.jsx', content: 'x'.repeat(maxAgentBatchBytes + 1) }]);
    expect(error).toMatch(/nothing was saved/);
    expect(error).toMatch(/several batches/);
    expect(error).toMatch(/one component per file/);
    expect(error).not.toMatch(/48-file|48 files/);
  });
  it('refuses too many files', () => {
    const files = Array.from({ length: maxAgentBatchFiles + 1 }, (_, i) => ({ path: `core/f${i}.ts`, content: '' }));
    expect(agentWriteBatchError(files)).toMatch(/at most 10 files/);
  });
});
