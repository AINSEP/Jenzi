import assert from 'node:assert/strict';

/** Inspect the live caller's final window event and real clickable reply, not
 * just the model's textual tool receipt. The owner chooses when to navigate. */
export async function appLink(tab, events, original, route) {
  const effects = events.filter(({ kind, data }) => kind === 'window' &&
    ['app-link', 'navigate', 'history'].includes(data.type));
  assert.deepEqual(effects.map(({ data }) => [data.type, data.route]), [['app-link', route]]);
  assert.deepEqual(events.at(-2), effects[0], 'Offer one link after all other turn effects');
  assert.equal(events.at(-1).kind, 'end');
  const { replyId } = effects[0].data;
  assert.ok(replyId, 'An app link belongs to one assistant reply');
  const row = tab.locator('[data-agent-element="chat-transcript"] [data-message-id="' + replyId + '"]');
  const link = row.getByRole('link', { name: /^Open .+/ });
  await link.waitFor({ timeout: 10_000 });
  assert.equal(await link.count(), 1);
  assert.equal(await link.getAttribute('href'), route);
  assert.equal(tab.url(), original, 'The assistant must leave the current page in place');
  return link;
}

export async function followAppLink(tab, events, original, route) {
  const link = await appLink(tab, events, original, route);
  await link.click({ timeout: 10_000 });
  await tab.waitForURL(new URL(route, original).href, { timeout: 10_000 });
}
