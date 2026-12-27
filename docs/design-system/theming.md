# Theme authoring

In Appearance, open **Themes → What a theme needs → Download template** to get the current token catalog and its required roles. Inspect a [built-in theme](../../features/appearance/src/themes/glide/theme.css) for an example of scheme overrides. Put shared values in `:root` and scheme-specific values in the matching `:root[data-color-scheme="light"]` or `:root[data-color-scheme="dark"]` block. Keep page layout and component selectors in their respective stylesheets.

A portable theme pairs `manifest.json` with `theme.css` and any font or backdrop files named by the manifest. Use [the package validator](../../features/appearance/src/shared/theme-package.ts) as the reference for accepted fields and assets. Import the package, switch between light and dark, and confirm that an export followed by a reimport preserves the intended look.

Review a page with the default theme and a contrasting theme. Check text and primary action contrast, focus visibility, and typography at narrow widths. Apply the [same token roles](tokens.md) when designing a bespoke page.
