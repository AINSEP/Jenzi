import { constants } from 'node:fs';
import { access, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';

export const ainsepInstall = 'Load the AINSEP extension in Chrome, then from the AINSEP checkout run `node src/companion/ainsep.mjs install YOUR_EXTENSION_ID` with Node.js 22 or later.';

/** Evaluate the current request, not carried transcript or generated guidance. @param {string} message */
export function requestsAinsep(message) {
  return /\b(?:browse (?:the )?(?:web|internet)|(?:search|check) (?:the )?(?:web|internet|online)|look (?:it )?up online|(?:logged|signed)[ -]in browsing)\b/i.test(message)
    || /\b(?:use|open|visit|navigate to|look at|inspect|check|read|screenshot|search|continue (?:in|on))\s+(?:the |my |a |this )?(?:browser(?: tab)?|Chrome|Firefox|AINSEP|website|https?:\/\/)/i.test(message)
    || /\b(?:in|using) (?:my |the )?(?:Chrome|Firefox|AINSEP|browser tab)\b/i.test(message);
}

/** Read AINSEP's user-local discovery record, never a record from the project. */
export async function discoverAinsep() {
  const file = process.platform === 'win32'
    ? join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'ainsep', 'companion.json')
    : join(homedir(), '.local', 'share', 'ainsep', 'companion.json');
  try {
    const record = JSON.parse(await readFile(file, 'utf8'));
    if (record?.schema !== 1 || typeof record.node !== 'string' || typeof record.entry !== 'string' ||
        !isAbsolute(record.node) || !isAbsolute(record.entry)) return undefined;
    await Promise.all([access(record.node, constants.X_OK), access(record.entry, constants.R_OK)]);
    return { command: record.node, args: [record.entry, 'mcp'] };
  } catch {
    return undefined;
  }
}
