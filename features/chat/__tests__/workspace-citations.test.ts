import { bindSavedFiles } from '../src/react/run-files.ts';
import { expect, test } from 'vitest';
import { citationLabel, citationTargets, displayCitations, resolveCitation } from '../src/workspace-citations.ts';

const root = '/Users/Someone/Application Support/Jenzi/app-a/files';
const path = 'web/src/Player.jsx';
const files = { [path]: 'hello' };
const url = 'file:///Users/Someone/Application%20Support/Jenzi/app-a/files/web/src/Player.jsx#L79-L80';

test('local and app-relative links use the exact workspace snapshot and line range', () => {
  const expected = { path, start: 79, end: 80 };
  expect(resolveCitation(url, [root], files)).toEqual(expected);
  expect(resolveCitation(path + '#L79-L80', [root], files)).toEqual(expected);
  expect(citationLabel(expected)).toBe('Player.jsx · lines 79–80');
  expect(citationLabel({ path, start: 1, end: 1 })).toBe('Player.jsx · line 1');
});

test('other roots, missing files, hostile URLs and traversal never reach Code', () => {
  for (const target of [url.replace('/app-a/', '/app-b/'), url.replace('/Users/', '/tmp/'), url.replace('file:///', 'file://evil/'),
    url.replace('/files/', '/files/%2e%2e/files/'), 'file:///etc/passwd', 'web/src/Missing.jsx', '../' + path, '/' + path,
    path + '#L12-L4', path + '#L0', path + '#L2?foo', 'constructor', '%', 'https://example.com/' + path]) {
    expect(resolveCitation(target, [root], files), target).toBeUndefined();
  }
});

test('a display projection hides the raw file URL without rewriting receipts, code samples or web links', () => {
  const raw = '[Player.jsx](' + url + ')';
  const content = raw + ' and [docs](https://example.com) and `[demo](src/App.jsx)`';
  const reply = { role: 'assistant' as const, content, id: 'a', events: [{ kind: 'text' as const, text: content }] };
  const visible = displayCitations(reply);
  expect(citationTargets(visible)).toEqual([url]);
  expect(visible.content).toBe('Player.jsx and [docs](https://example.com) and `[demo](src/App.jsx)`');
  expect(visible.events?.[0]).toEqual({ kind: 'text', text: visible.content });
  const split = displayCitations({ ...reply, events: [
    { kind: 'text', text: content.slice(0, 20) }, { kind: 'text', text: content.slice(20) },
  ] });
  expect(split.events).toEqual(visible.events);
  expect(reply.content).toContain(url);
  expect(displayCitations({ ...reply, role: 'user' }).content).toContain(url);
});

test('a saved file stays a Markdown link and opens only through the action for its run', () => {
  const content = '[Source](#run-file/source)';
  const reply = { role: 'assistant' as const, content, id: 'reply', runId: 'run' };
  expect(displayCitations(reply).content).toBe(content);
  const actions = new Map<string, Map<string, () => void>>();
  const opened: string[] = [];
  const release = bindSavedFiles(actions, 'run', [{ fileId: 'source', path }], link => opened.push(link.path));
  expect(actions.get('other')).toBeUndefined();
  expect(actions.get('run')?.get('other')).toBeUndefined();
  expect(opened).toEqual([]);
  actions.get('run')?.get('source')?.();
  expect(opened).toEqual([path]);
  release();
  expect(actions.has('run')).toBe(false);
});
