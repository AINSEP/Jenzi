import { describe, expect, it, vi } from 'vitest';
import { createPhonePreview } from '../src/server/expo-phone.ts';
import type { PreviewPhoneRunner } from '../src/server/expo-host.ts';

// A stand-in for `expo start --lan`: it hands out one QR link and keeps running until its signal aborts.
const runPhone: PreviewPhoneRunner = async ({ signal, send }) => {
  signal.throwIfAborted();
  send('exp://192.0.2.10:8081');
  await new Promise(resolve => signal.aborted ? resolve(undefined) : signal.addEventListener('abort', resolve, { once: true }));
};
const prepare = async () => ({ app: { name: 'Fieldnotes' }, files: {} });
const phonePreview = () => createPhonePreview({ dataDir: '/nonexistent', expoModules: '', metroConfig: '', runPhone, expoAppFiles: {} });

describe('one phone preview at a time', () => {
  // Codex verify (slice 1): the page cancels a start and asks again at once (React re-runs its effects,
  // or the owner reloads). The server can get the second request before it notices the first was cancelled.
  it('reopening the same app replaces its own earlier start instead of failing', async () => {
    const phone = phonePreview();
    const sent: string[] = [];
    const cancelledByPage = new AbortController(); // the server hasn't heard about the cancel yet
    const first = phone.open({ id: 'app-1', signal: cancelledByPage.signal, send: url => sent.push('first ' + url), prepare });
    const owner = new AbortController();
    const second = phone.open({ id: 'app-1', signal: owner.signal, send: url => sent.push('second ' + url), prepare });
    await expect(first).resolves.toBeUndefined();
    await vi.waitFor(() => expect(sent).toContain('second exp://192.0.2.10:8081'));
    expect(phone.status('app-1')).toBe('ready');
    owner.abort();
    await second;
    expect(phone.status('app-1')).toBe('stopped');
  });

  it('a different app still waits for the owner to close the running phone preview', async () => {
    const phone = phonePreview();
    const owner = new AbortController();
    const running = phone.open({ id: 'app-1', signal: owner.signal, send: () => {}, prepare });
    await expect(phone.open({ id: 'app-2', signal: new AbortController().signal, send: () => {}, prepare }))
      .rejects.toThrow('Close the other phone preview in Jenzi before opening a new one.');
    owner.abort();
    await running;
  });
});
