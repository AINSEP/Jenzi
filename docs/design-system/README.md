# Design system

Use one default theme for first launch and a shared multi-theme token contract for every page. The [default configuration](../../features/appearance/src/themes/config.ts) supplies the initial theme. The saved Appearance selection controls subsequent launches, and the initial color scheme follows the system. Keep theme selection in Appearance so pages can share the same choice.

The default gives new pages a predictable starting point. The contract lets a saved theme change their appearance without requiring a second page implementation. Use semantic roles in page code and keep theme-specific visuals in the theme package. Once a token is public, preserve its role when changing the default. Add new optional roles with a shared fallback and verify existing theme packages still load.

## Foundation

- [Design tokens](tokens.md)
- [Interface primitives](primitives.md)
- [Theme authoring](theming.md)

## Page patterns

- [Navigation and chrome](navigation.md)
- [Authentication](authentication.md)
- [Marketing](marketing.md)
- [App shell](app-shell.md)
- [System pages](system-pages.md)
