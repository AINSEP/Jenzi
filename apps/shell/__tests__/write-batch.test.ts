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
    expect(agentWriteBatchError(files)).toMatch(/at most 25 files/);
  });
  it('lets a whole feature of 25 small files go in one call, so screens are not merged into one file', () => {
    expect(maxAgentBatchFiles).toBe(25);
    const files = Array.from({ length: 25 }, (_, i) => ({ path: `mobile/src/features/f${i}/View.tsx`, content: 'x'.repeat(1_500) }));
    expect(agentWriteBatchError(files)).toBeUndefined();
  });
  it('keeps the byte limit even with few files', () => {
    expect(maxAgentBatchBytes).toBe(48_000);
    expect(agentWriteBatchError([{ path: 'core/a.ts', content: 'x'.repeat(maxAgentBatchBytes + 1) }])).toMatch(/nothing was saved/);
  });
  it('counts UTF-8 bytes across the entire batch and allows exactly 48,000', () => {
    const pair = [{ content: '界'.repeat(8_000) }, { content: 'é'.repeat(12_000) }];
    expect(agentWriteBatchError(pair)).toBeUndefined();
    expect(agentWriteBatchError([...pair, { content: '!' }])).toMatch(/48 KB.*nothing was saved/);
  });
});
