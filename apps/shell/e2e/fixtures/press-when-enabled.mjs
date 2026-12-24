import { setTimeout as delay } from 'node:timers/promises';

/**
 * Presses a button that a preview refresh can disable again at any moment. Playwright's click() checks the button
 * and then presses it; a refresh that starts between the two makes the press do nothing, with no error.
 * Checking and pressing in one step inside the page leaves no gap.
 */
export async function pressWhenEnabled(button, timeoutMs = 15_000) {
  for (const until = Date.now() + timeoutMs; Date.now() < until; await delay(50)) {
    if (await button.evaluate(element => !element.disabled && (element.click(), true), undefined, { timeout: timeoutMs })) return;
  }
  throw new Error(`${button} stayed disabled for ${timeoutMs} ms.`);
}
