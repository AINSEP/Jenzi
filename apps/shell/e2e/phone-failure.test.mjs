import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { savePhoneFailure } from './phone-preview.mjs';

test('a failed QR wait keeps a screenshot and redacted logs, even when one part cannot be read', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'jenzi-phone-failure-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const token = 'ghp_' + 'a'.repeat(36);
  await savePhoneFailure({
    page: { screenshot: ({ path }) => writeFile(path, 'picture') },
    dir,
    sections: {
      'Server incidents': () => 'Metro stopped with ' + token + ' at exp://192.0.2.1:5410',
      'Phone session folders': () => Promise.reject(new Error('no such folder')),
      'Metro output and phone status': () => new Promise(() => {}),
      'Phone panel': () => 'Starting',
    },
  }, 50);
  const log = await readFile(join(dir, 'phone-qr-failure.log'), 'utf8');
  assert.ok(!log.includes(token) && !log.includes('192.0.2.1'), log);
  assert.match(log, /## Server incidents\nMetro stopped with /);
  assert.match(log, /Could not read: no such folder/);
  assert.match(log, /Could not read: No answer within 0\.05 s/);
  assert.match(log, /## Phone panel\nStarting/);
  assert.equal(await readFile(join(dir, 'phone-qr-failure.png'), 'utf8'), 'picture');
});
