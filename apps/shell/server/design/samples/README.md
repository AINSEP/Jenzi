# Black-and-white sample board

Each folder is one fictional app with four HTML screens. `samples.ts` combines
the local CSS, device chrome, and screen markup into standalone editable HTML
when a board is created. Changes to these source files affect future imports
only. The device chrome is a 9:41 status bar and a bottom home indicator, not
part of any app's navigation. The controls represent static design states.

| Direction | App | Design system |
| --- | --- | --- |
| Editorial Mono | Folio, an independent long-form reader | Pure black and white, Helvetica Neue, 24 px margins, numbered indices, strong type scale, and ruled rows. The stair-step drawing is a recurring editorial device. |
| Quiet Luxury | Maison Varenne, an independent watch boutique | Warm paper and ink, a system serif for display, tracked sans labels, 28 px margins, and flat watch illustrations on neutral paper. The same model, reference, and price carry through checkout. |
| Technical Mono | Ledger, a personal finance app | Near-black surface, white accents, solid hairlines, 20 px margins, tabular mono balances and dates, and dense but consistent rows. The same account and payment data carry across views. |

All artwork is inline SVG geometry. All type is system type. No previews need
external resources. Label and body text targets at least 4.5:1 contrast.
