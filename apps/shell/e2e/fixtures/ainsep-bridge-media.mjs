import { randomUUID } from 'node:crypto';
import { launchChromium } from '../chromium.mjs';

/** The private MCP companion can touch only this in-memory, network-disabled tab. */
export async function mediaTab() {
  // The isolated MCP companion owns this offline browser and closes it when its wire session ends.
  const browser = await launchChromium();
  const page = await browser.newPage({ viewport: { width: 320, height: 200 }, offline: true });
  await page.setContent('<title>Attachment lab</title><input type=file><h1>Before</h1>');
  const cdp = await page.context().newCDPSession(page);
  let recordingId;
  let frames = 0;
  cdp.on('Page.screencastFrame', ({ data, sessionId }) => {
    if (Buffer.from(data, 'base64').readUInt32BE() === 0x89504e47) frames++;
    void cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
  });
  async function call(name, args) {
    if (args.tabId !== 27) throw new Error('Unshared tab');
    if (name === 'browser_extract') return { [args.fields[0].name]: await page.title() };
    if (name === 'browser_screenshot') {
      const bytes = await page.screenshot({ type: 'png' });
      return { magic: bytes.subarray(0, 8).toString('hex'), width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
    }
    if (name === 'browser_upload') {
      if (args.ref !== '00000000-0000-4000-8000-000000000001:1' ||
          args.fileIds?.length !== 1 || args.fileIds[0] !== '00000000-0000-4000-8000-000000000002') throw new Error('Unstaged upload');
      const input = page.locator('input');
      await input.setInputFiles({ name: 'fixture.txt', mimeType: 'text/plain', buffer: Buffer.from('local attachment') });
      return input.evaluate(async element => ({ name: element.files[0].name, content: await element.files[0].text() }));
    }
    if (name === 'browser_record' && args.action === 'start') {
      recordingId = randomUUID();
      await cdp.send('Page.startScreencast', { format: 'png' });
      await page.locator('h1').evaluate(element => { element.textContent = 'After'; });
      return { recordingId };
    }
    if (name === 'browser_record' && args.action === 'stop' && recordingId) {
      await cdp.send('Page.stopScreencast');
      return { recordingId, frames };
    }
    throw new Error('Unsupported media action');
  }
  return { call, close: () => browser.close() };
}
