import { describe, expect, it, vi } from 'vitest';
import { fixedSdk } from './expo-fake-npm.ts';
import { createPhonePreview } from '../src/server/expo-phone.ts';
import type { PreviewPhoneRunner } from '../src/server/expo-host.ts';

// A stand-in for `expo start --lan`: it hands out one QR link and keeps running until its signal aborts.
const runPhone: PreviewPhoneRunner = async ({ signal, send }) => {
  signal.throwIfAborted();
  send('exp://192.0.2.10:8081');
  await new Promise(resolve => signal.aborted ? resolve(undefined) : signal.addEventListener('abort', resolve, { once: true }));
};
const prepare = async () => ({ app: { name: 'Fieldnotes' }, files: {} });
const phonePreview = () => createPhonePreview({ dataDir: '/nonexistent', sdk: fixedSdk(''), metroConfig: '', runPhone, expoAppFiles: {} });

describe('one phone preview at a time', () => {
  it('an approved share survives the tool signal and panels attach only to that session', async () => {
    const phone = phonePreview();
    const turn = new AbortController();
    let prepares = 0;
    const request = { id: 'app-1', signal: turn.signal, send() {}, prepare: async () => {
      prepares++;
      return { ...await prepare(), revision: 'reviewed' };
    } };
    await phone.open({ ...request, assistant: 'start' });
    turn.abort();
    const session = phone.assistantSession(request.id);
    expect(session).toBeDefined();
    const links: string[][] = [];
    const panel = { ...request, signal: new AbortController().signal,
      joinShare: { session, send: (url: string, revision: string) => links.push([url, revision]) } };
    await expect(phone.open({ ...panel, id: 'app-2' })).rejects.toThrow('stopped');
    await phone.stop('app-2');
    const reading = phone.open(panel);
    await vi.waitFor(() => expect(links).toEqual([['exp://192.0.2.10:8081', 'reviewed']]));
    expect(phone.checkedRevision(request.id)).toBe('reviewed');
    await phone.stop(request.id);
    await reading;
    await expect(phone.open(panel)).rejects.toThrow('stopped');
    expect(prepares).toBe(1);
  });

  it('an explicit stop cancels a restart waiting for the previous Metro to exit', async () => {
    const phone = phonePreview();
    const links: string[] = [];
    const request = { id: 'app-1', signal: new AbortController().signal, prepare, send: (url: string) => links.push(url) };
    await phone.open({ ...request, assistant: 'start' });
    const replacing = phone.open({ ...request, assistant: 'restart' });
    await phone.stop(request.id);
    await replacing;
    expect(phone.status(request.id)).toBe('stopped');
    expect(links).toHaveLength(1);
  });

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

  // Codex verify (slice 1, round 2): with app-1 already sharing, two restarts of app-1 arrived together.
  // Both waited for the old session, then the slower one found the faster one's new session and failed.
  it('two restarts of a sharing app at once end with the later one sharing and neither failing', async () => {
    const phone = phonePreview();
    const sent: string[] = [];
    const owner = new AbortController();
    const sharing = phone.open({ id: 'app-1', signal: owner.signal, send: url => sent.push('sharing ' + url), prepare });
    await vi.waitFor(() => expect(phone.status('app-1')).toBe('ready'));
    const earlier = new AbortController();
    const later = new AbortController();
    const restarts = [
      phone.open({ id: 'app-1', signal: earlier.signal, send: url => sent.push('earlier ' + url), prepare }),
      phone.open({ id: 'app-1', signal: later.signal, send: url => sent.push('later ' + url), prepare }),
    ];
    await expect(sharing).resolves.toBeUndefined();
    await expect(restarts[0]).resolves.toBeUndefined();
    await vi.waitFor(() => expect(sent).toContain('later exp://192.0.2.10:8081'));
    expect(phone.status('app-1')).toBe('ready');
    later.abort();
    await expect(restarts[1]).resolves.toBeUndefined();
    expect(phone.status('app-1')).toBe('stopped');
  });

  it('cancelling while the phone preview is still starting stops it without sending a QR link', async () => {
    let starting!: () => void;
    const inFlight = new Promise<void>(resolve => { starting = resolve; });
    const runPhone: PreviewPhoneRunner = async ({ signal, send }) => {
      starting();
      await new Promise(resolve => signal.aborted ? resolve(undefined) : signal.addEventListener('abort', resolve, { once: true }));
      send('exp://192.0.2.10:8081');
    };
    const phone = createPhonePreview({ dataDir: '/nonexistent', sdk: fixedSdk(''), metroConfig: '', runPhone, expoAppFiles: {} });
    const sent: string[] = [];
    const owner = new AbortController();
    const opening = phone.open({ id: 'app-1', signal: owner.signal, send: url => sent.push(url), prepare });
    await inFlight;
    expect(phone.status('app-1')).toBe('pending');
    await phone.stop('app-1');
    await expect(opening).resolves.toBeUndefined();
    expect(sent).toEqual([]);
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

describe('phone logs per app', () => {
  const chatty = (lines: string[]): PreviewPhoneRunner => async ({ signal, send, onLog }) => {
    for (const line of lines) onLog?.(line);
    send('exp://192.0.2.10:8081');
    await new Promise(resolve => signal.aborted ? resolve(undefined) : signal.addEventListener('abort', resolve, { once: true }));
  };

  it('keeps a bounded tail of the running app\'s Metro output and drops it for another app', async () => {
    const phone = createPhonePreview({ dataDir: '/nonexistent', sdk: fixedSdk(''), metroConfig: '',
      runPhone: chatty(['x'.repeat(30_000), 'ERROR (android) boom\n']), expoAppFiles: {} });
    const owner = new AbortController();
    const running = phone.open({ id: 'app-1', signal: owner.signal, send() {}, prepare });
    await vi.waitFor(() => expect(phone.status('app-1')).toBe('ready'));
    const tail = phone.logs('app-1');
    expect(tail.endsWith('ERROR (android) boom\n')).toBe(true);
    expect(tail.length).toBeLessThanOrEqual(16_000);
    expect(phone.logs('app-2')).toBe('');
    owner.abort();
    await running;
    expect(phone.logs('app-1'), 'The tail outlives the session so a crash can still be read').toContain('boom');
  });
});
