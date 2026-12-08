import { writeFile } from 'node:fs/promises';

export function proveTool(t, id, scope) {
  if (process.env.JENZI_TOOL_EVIDENCE) t.log('jenzi-tool-proof', { id, scope, attempt: t.attempt });
}

// IDs are process-local. The runner starts a separate reporter for each test file.
export default async function* evidence(source) {
  const pending = new Map(), covered = new Map();
  for await (const { type, data } of source) {
    if (type === 'test:log' && data.message === 'jenzi-tool-proof') {
      const key = `${data.testId}:${data.data.attempt ?? 0}`;
      if (!pending.has(key)) pending.set(key, []);
      pending.get(key).push(data.data);
    } else if (type === 'test:pass' || type === 'test:fail') {
      const key = `${data.testId}:${data.details?.attempt ?? 0}`;
      if (type === 'test:pass' && !['skip', 'todo', 'expectFailure'].some(key => Object.hasOwn(data, key))) {
        for (const { id, scope } of pending.get(key) ?? []) covered.set(JSON.stringify([scope, id]), { id, scope });
      }
      pending.delete(key);
    }
  }
  await writeFile(process.env.JENZI_TOOL_EVIDENCE, JSON.stringify([...covered.entries()].sort().map(([, row]) => row)) + '\n');
}
