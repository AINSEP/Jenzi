import { chromium } from '/Users/la/Programming/Tovu/node_modules/playwright/index.mjs';
import fs from 'fs';

const TD = fs.readFileSync('/Users/la/Programming/Jini/packages/ui/src/features/tabbed-dialog/styles/tabbed-dialog.css','utf8');
const TK = fs.readFileSync('/Users/la/Programming/Jini/packages/tokens/src/tokens.css','utf8');

const NAMES = ['--jini-bg-panel','--jini-bg-elevated','--jini-bg-subtle','--jini-text','--jini-text-strong',
  '--jini-text-muted','--jini-text-disabled','--jini-border','--jini-border-strong','--jini-accent',
  '--jini-accent-hover','--jini-success','--jini-danger','--jini-warning','--jini-backdrop',
  '--jini-shadow-xs','--jini-shadow-md','--jini-shadow-lg'];

// scenario -> [ordered stylesheet texts], rootAttr
const SCENARIOS = {
  'A. Zana TODAY   (tabbed-dialog, then tokens.css)': { css:[TD,TK], attr:null },
  'B. Zana FLIPPED (tokens.css, then tabbed-dialog)': { css:[TK,TD], attr:null },
  'C. Tovu TODAY   (tabbed-dialog only, no pin)':     { css:[TD],    attr:null },
  'D. Tovu PINNED  (tabbed-dialog only, data-theme=light)': { css:[TD], attr:'light' },
};

const body = `<div class="jini-tabbed-dialog-backdrop"><div class="jini-tabbed-dialog" id="dlg">
  <div class="jini-tabbed-dialog-chrome"></div></div></div>`;

const browser = await chromium.launch();
const results = {};
for (const [label, {css, attr}] of Object.entries(SCENARIOS)) {
  const ctx = await browser.newContext({ colorScheme: 'dark' });
  const page = await ctx.newPage();
  const styleTags = css.map(c => `<style>${c}</style>`).join('\n');
  await page.setContent(`<!doctype html><html${attr?` data-theme="${attr}"`:''}><head>${styleTags}</head><body>${body}</body></html>`);
  results[label] = await page.evaluate((names) => {
    const rootCS = getComputedStyle(document.documentElement);
    const dlg = document.getElementById('dlg');
    const dlgCS = getComputedStyle(dlg);
    const tokens = Object.fromEntries(names.map(n => [n, rootCS.getPropertyValue(n).trim()]));
    return { tokens, rendered: {
      'dialog background-color': dlgCS.backgroundColor,
      'dialog color':            dlgCS.color,
      'dialog border-color':     dlgCS.borderTopColor,
      'dialog border-radius':    dlgCS.borderTopLeftRadius,
    }};
  }, NAMES);
  await ctx.close();
}
await browser.close();
fs.writeFileSync(process.argv[2], JSON.stringify(results,null,2));

const labels = Object.keys(results);
console.log('\n=== RENDERED (what the operator actually sees), prefers-color-scheme: dark ===');
for (const k of Object.keys(results[labels[0]].rendered)) {
  console.log('\n  ' + k);
  for (const L of labels) console.log('    ' + L.padEnd(52) + results[L].rendered[k]);
}
console.log('\n=== TOKEN VALUES: A (Zana today) vs B (order flipped) ===');
let diff = 0;
for (const n of NAMES) {
  const a = results[labels[0]].tokens[n], b = results[labels[1]].tokens[n];
  if (a !== b) { diff++; console.log(`  DIFFERS ${n}\n     A: ${a}\n     B: ${b}`); }
}
console.log(`\n  ${diff} of ${NAMES.length} names differ between A and B.`);
console.log('\n=== TOKEN VALUES: C (Tovu today, dark OS, unpinned) vs D (Tovu pinned light) ===');
let d2 = 0;
for (const n of NAMES) {
  const c = results[labels[2]].tokens[n], d = results[labels[3]].tokens[n];
  if (c !== d) { d2++; console.log(`  DIFFERS ${n}\n     C(unpinned): ${c}\n     D(pinned)  : ${d}`); }
}
console.log(`\n  ${d2} of ${NAMES.length} names differ between C and D.`);
