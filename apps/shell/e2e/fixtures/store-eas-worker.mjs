import { createHash, randomUUID } from 'node:crypto';

export const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export const artifact = ({ appId, store }, buildNumber) => Buffer.from([appId, store, buildNumber].join(':'));

export function fakeWorker(consoleState, keys) {
  const calls = [];
  const selected = new Map();
  let interrupt = false;
  async function build(scope) {
    const { appId, store } = scope;
    const key = appId + store;
    if (!selected.has(key)) selected.set(key, { buildNumber: 1, attachmentId: randomUUID() });
    const row = selected.get(key);
    return { ...row, identifier: 'org.fixture.' + appId.replaceAll('-', ''), profile: 'store',
      buildHash: hash(artifact(scope, row.buildNumber)), sourceRevision: hash(appId + row.buildNumber),
      format: store === 'google-play-publishing' ? 'aab' : 'ipa' };
  }
  return { calls, build,
    advance({ appId, store }) {
      const key = appId + store;
      selected.set(key, { buildNumber: selected.get(key).buildNumber + 1, attachmentId: randomUUID() });
    },
    interrupt() { interrupt = true; },
    async submit(receipt, key) {
      if (!keys.has(hash(key)) || !['draft', 'upload'].includes(receipt.effect) ||
          (await build(receipt)).buildHash !== receipt.buildHash) throw new Error('Invalid fake EAS request.');
      calls.push({ ...receipt });
      consoleState.write(receipt);
      if (interrupt) { interrupt = false; throw new Error('Lost upload response.'); }
    },
    async read(receipt) {
      return { worker: calls.find(row => row.requestId === receipt.requestId) ?? null,
        console: await consoleState.read(receipt) };
    },
  };
}
