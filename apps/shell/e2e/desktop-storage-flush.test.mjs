import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { bindStorageFlush } from '../composition/desktop/storage-flush.ts';

test('quitting writes the window session storage to disk', () => {
  const app = new EventEmitter();
  let flushed = 0;
  bindStorageFlush(app, { flushStorageData: () => { flushed += 1; } });
  assert.equal(flushed, 0);
  app.emit('will-quit');
  assert.equal(flushed, 1);
});

test('the desktop entry flushes its window session', () => {
  const entry = readFileSync(new URL('../desktop.mjs', import.meta.url), 'utf8');
  assert.match(entry, /bindStorageFlush\(app, session\.defaultSession\)/);
});
