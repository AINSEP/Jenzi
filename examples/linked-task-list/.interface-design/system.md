# Fieldnotes design

Fieldnotes is a shared working list, styled like a quiet notebook. Give the list and its controls the most room. Use a flat graphite surface, a leaf-green action color, and solid dividers. Keep the existing alternate looks available through the same Board setting.

On a narrow screen, show the board context and progress first, then filters, a visible task label, entry, and the list. Put appearance choices after the list. Use system type, 16px for input text, and at least 44px hit areas. Labels, text, and a checkmark carry meaning independently of color. Keep error, pending, empty, and completed states legible in each palette.

Share the palette in `packages/core/theme/tokens.ts`. Keep task rules and the shared Board separate from the presentation.

## Web design candidates

Original is still the default. The **Web design** picker previews another layout in the current web frame without writing to the Board or remounting the task model. A standalone web URL can opt in with `?design=ledger`, `?design=console` or `?design=pinboard`. An unknown value falls back to Original.

| Direction | Composition | Foundations |
| --- | --- | --- |
| Ledger | A quiet, one-column working sheet, with rules between rows and progress at the top edge | Warm paper, ink green, Georgia display type, compact square corners |
| Console | A progress rail beside a contained task panel at 768px and up, stacked below | Cool neutral surfaces, a solid navy progress panel, cobalt actions, tabular mono for the percentage |
| Pinboard | A manila header and two columns of task notes at 704px and up, one column below | Terracotta accents, rounded display type, solid offset edges, one decorative notebook sketch |

The candidates use one 4px-based spacing scale, 16px body and input text, visible focus outlines and touch-sized controls. Their paper, action and state tokens are scoped to each layout. Selecting **Design palette** uses that design's colors on web while Expo uses the original shared default. **Light**, **Bold** and **Pastel** override the design palette on web and still sync to Expo. Use the theme names and Board IDs already in `packages/core`.
