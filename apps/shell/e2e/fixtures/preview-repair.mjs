import assert from 'node:assert/strict';
import { realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const repairAction = tab => tab.getByRole('tabpanel', { name: 'Preview' }).getByRole('button', { name: 'Fix it', exact: true });

export async function scriptReactRepair(fixture, id, path, source, extra = []) {
  const cwd = await realpath(join(fixture.profile, id, 'files'));
  await writeFile(join(fixture.scratch, 'repair-steps.json'), JSON.stringify({ cwd, steps: [
    { toolId: 'workspace.preview_status', input: {}, read: true },
    { toolId: 'workspace.read', input: { path }, read: true },
    { toolId: 'workspace.write_files', input: { files: { [path]: source } } },
    ...extra,
  ] }));
}

export async function clickRepair(tab, onReply) {
  // Jini cancels its own reader at the terminal frame. Keep a fixture-only stream reader.
  await tab.evaluate(() => {
    const fetchOriginal = window.fetch;
    window.__repairStream = new Promise((resolve, reject) => {
      window.fetch = async (...args) => {
        const response = await fetchOriginal(...args);
        if (response.headers.get('content-type')?.startsWith('text/event-stream')) {
          window.fetch = fetchOriginal;
          response.clone().text().then(resolve, reject);
        }
        return response;
      };
    });
  });
  const [response] = await Promise.all([tab.waitForResponse(res => res.url().endsWith('/api/tools/call') && res.request().postDataJSON()?.tool === 'agent.reply', { timeout: 15_000 }), repairAction(tab).click()]);
  if (!response.ok()) assert.fail('Repair admission refused: ' + response.status() + ' ' + await response.text());
  await onReply?.(response.request().postDataJSON().input);
  const body = await tab.evaluate(() => window.__repairStream);
  assert.match(body, /event: end/, body);
  assert.doesNotMatch(body, /event: error/, body);
  return response.request().postDataJSON().input;
}
