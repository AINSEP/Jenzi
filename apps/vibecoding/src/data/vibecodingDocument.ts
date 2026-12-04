/**
 * @file The one real artifact `@jini-ai/vibecoding/react` actually drives in Jenzi Vibecoding: a
 * single, self-contained HTML document with a handful of `data-agent-element`-tagged regions
 * (`@jini-ai/vibecoding/html`'s tagged-region `EditTarget` — the only `EditTarget` this package
 * ships an implementation for today; see its README). Everything else in `../data/mock.ts` (the
 * file tree, the React source snippet, the terminal log) is `Workbench.tsx`'s pre-existing static
 * mock of a different, NOT-YET-BUILT kind of host — a multi-file project — and is left exactly as
 * it was; this document is a second, independent artifact the "Preview" tab and the composer's
 * vibecoding macros drive for real.
 *
 * `PROPOSE_EDITS_MACROS` is the mock-transport-era stand-in for what a real agent would decide on
 * its own: which region to rewrite and with what content. `chatTransport.ts`'s scripted replies
 * pick a plausible-sounding response by keyword; these macros are looked up by discovery-item id
 * from `BaseChat.tsx`'s `onDiscoverySelect` and call the REAL `vibecoding.propose_edits` tool
 * (`@jini-ai/vibecoding/react`'s `VibecodingToolRunner`) with real markup, so picking one from the
 * composer's "+"/"/" menu produces a genuine, undoable edit the file viewer and live renderer both
 * reflect — not merely a chat bubble that claims one happened.
 */

/** The document `@jini-ai/vibecoding/html`'s tagged-region target starts from. Four regions —
 *  `navbar`, `hero`, `pricing`, `footer` — mirror the section names `../data/mock.ts`'s existing
 *  file-tree/terminal narrative already uses (Navbar.tsx, Hero.tsx, Pricing.tsx, Footer.tsx), so
 *  the two mocks tell one consistent story even though only this one is backed by real edits. */
export const INITIAL_DOCUMENT_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Glassmorphic Landing Page</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: ui-sans-serif, system-ui, sans-serif; background: #0f1220; color: #f4f4f7; }
  a { color: inherit; }
  .wrap { max-width: 960px; margin: 0 auto; padding: 0 24px; }
  .navbar { display: flex; align-items: center; justify-content: space-between; padding: 18px 0; }
  .navbar .brand { font-weight: 700; letter-spacing: 0.02em; }
  .navbar nav a { margin-left: 20px; font-size: 14px; opacity: 0.85; text-decoration: none; }
  .hero { padding: 96px 0 72px; text-align: center; background: radial-gradient(circle at 50% 0%, #3a3fae66, transparent 60%); }
  .hero h1 { font-size: 44px; margin: 0 0 16px; }
  .hero p { opacity: 0.8; font-size: 18px; margin: 0 auto 28px; max-width: 520px; }
  .hero .cta { display: inline-block; padding: 12px 28px; border-radius: 999px; background: #7c7ff2; color: #0f1220; font-weight: 600; text-decoration: none; }
  .pricing { display: flex; gap: 20px; padding: 48px 0 72px; justify-content: center; flex-wrap: wrap; }
  .plan { flex: 1 1 220px; max-width: 260px; padding: 28px 22px; border-radius: 16px; background: rgba(255,255,255,0.06); backdrop-filter: blur(6px); border: 1px solid rgba(255,255,255,0.08); }
  .plan h3 { margin: 0 0 6px; }
  .plan .price { font-size: 28px; font-weight: 700; margin: 8px 0 16px; }
  .footer { padding: 32px 0; text-align: center; opacity: 0.6; font-size: 13px; border-top: 1px solid rgba(255,255,255,0.08); }
</style>
</head>
<body>
<div class="wrap">
  <header class="navbar" data-agent-element="navbar" data-agent-role="region" data-agent-label="Navbar">
    <span class="brand">Aurora</span>
    <nav><a href="#pricing">Pricing</a><a href="#">Docs</a><a href="#">Sign in</a></nav>
  </header>
</div>
<section class="hero" data-agent-element="hero" data-agent-role="region" data-agent-label="Hero">
  <div class="wrap">
    <h1>Ship glassy interfaces, fast.</h1>
    <p>Aurora gives your team a production-ready glassmorphic starting point &mdash; hero, pricing, and everything between.</p>
    <a class="cta" href="#pricing">Get started</a>
  </div>
</section>
<div class="wrap">
  <section class="pricing" id="pricing" data-agent-element="pricing" data-agent-role="region" data-agent-label="Pricing">
    <div class="plan"><h3>Starter</h3><div class="price">$0</div><p>For trying things out.</p></div>
    <div class="plan"><h3>Growth</h3><div class="price">$29</div><p>For a small, fast-moving team.</p></div>
    <div class="plan"><h3>Scale</h3><div class="price">$99</div><p>For everything after that.</p></div>
  </section>
  <footer class="footer" data-agent-element="footer" data-agent-role="region" data-agent-label="Footer">
    &copy; Aurora. Built with Jenzi Vibecoding.
  </footer>
</div>
</body>
</html>
`;

/** One composer macro: picking it calls `vibecoding.propose_edits` with `content` replacing
 *  `regionId`'s current inner markup outright (not a diff/patch — the same "full replacement per
 *  part" contract `ProposedEdit` documents in `@jini-ai/vibecoding/core`). */
export interface ProposeEditsMacro {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly regionId: string;
  readonly content: string;
  /** Shown as the tool-turn's undo-history label — see `EditHistory.transaction`'s own `label`. */
  readonly turnLabel: string;
}

export const PROPOSE_EDITS_MACROS: readonly ProposeEditsMacro[] = [
  {
    id: 'add-dark-mode',
    label: 'Add dark-mode toggle',
    description: 'Wire a theme switch into the navbar',
    regionId: 'navbar',
    turnLabel: 'Add dark-mode toggle',
    content:
      '<span class="brand">Aurora</span>' +
      '<nav><a href="#pricing">Pricing</a><a href="#">Docs</a><a href="#">Sign in</a>' +
      '<a href="#" onclick="document.body.classList.toggle(\'light\');' +
      "document.body.style.background = document.body.classList.contains('light') ? '#f4f4f7' : '';" +
      "document.body.style.color = document.body.classList.contains('light') ? '#0f1220' : '';" +
      'return false;">&#9788; Theme</a></nav>',
  },
  {
    id: 'full-bleed-hero',
    label: 'Make hero full-bleed',
    description: 'Stretch the hero section edge-to-edge',
    regionId: 'hero',
    turnLabel: 'Make hero full-bleed',
    content:
      '<div style="max-width:none;padding:0 5vw;">' +
      '<h1>Ship glassy interfaces, fast.</h1>' +
      '<p>Aurora gives your team a production-ready glassmorphic starting point &mdash; hero, pricing, and everything between.</p>' +
      '<a class="cta" href="#pricing">Get started</a></div>',
  },
  {
    id: 'swap-palette',
    label: 'Swap color palette',
    description: 'Try a warmer accent + background combo',
    regionId: 'hero',
    turnLabel: 'Swap color palette',
    content:
      '<div class="wrap" style="background:radial-gradient(circle at 50% 0%, #f2a65f66, transparent 60%);' +
      'margin:-96px auto -72px;padding:96px 24px 72px;">' +
      '<h1>Ship glassy interfaces, fast.</h1>' +
      '<p>Aurora gives your team a production-ready glassmorphic starting point &mdash; hero, pricing, and everything between.</p>' +
      '<a class="cta" href="#pricing" style="background:#f2a65f;">Get started</a></div>',
  },
];
