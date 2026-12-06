import { constants } from 'node:fs';
import { access, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';

export const ainsepInstall = 'Load the AINSEP extension in Chrome, then from the AINSEP checkout run `node src/companion/ainsep.mjs install YOUR_EXTENSION_ID` with Node.js 22 or later.';

const article = '(?:(?:the|my|a|this|that|our|your)\\s+)?';
const shared = '(?:(?:attached|shared|same|current|open|existing|active)\\s+){0,3}';
const browser = '(?:browser(?: tab| window)?|Chrome|Firefox|AINSEP)';
const target = `${article}(?:${shared}${browser}\\b|(?:attached|shared|same)\\s+tab\\b|website\\b|https?://)`;
const web = `${article}(?:(?:public|open)\\s+)?(?:web|internet)\\b`;
const visit = '(?:use|open|visit|navigate to|look at|inspect|check|read|summarize|screenshot|search|(?:continue|resume|go back) (?:in|on|to))';
const action = `(?:${visit}\\s+${target}|(?:browse|search|check)\\s+(?:${web}|online\\b)|look (?:it up|up)\\b[^.!?;\\n]{0,100}\\bonline\\b)`;
const explicitBrowser = new RegExp(`\\b${action}|\\b(?:in|using)\\s+${article}${shared}(?:Chrome|Firefox|AINSEP|browser tab)\\b`, 'i');
const noBrowser = new RegExp(`\\b(?:(?:do not|don't|does not|never|not(?: to)?|no need to|(?:please )?avoid|without)\\s+(?:ever\\s+)?${action}|(?:without|avoid|no)\\s+(?:(?:using|opening)\\s+)?(?:${article}${shared}${browser}\\b|(?:web|online) (?:search|browsing)\\b))`, 'i');

/** Evaluate only the current request. A direct opt-out wins over carryover from the previous turn. */
export function requestsAinsep(/** @type {string} */ message, previousUsedBrowser = false) {
  const request = message.replace(/[’‘]/g, "'")
    .replace(/"[^"\n]*"|“[^”\n]*”|`[^`]*`|(?<!\w)'[^'\n]+'(?!\w)/g, ' ');
  return !noBrowser.test(request) && (previousUsedBrowser || explicitBrowser.test(request));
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
