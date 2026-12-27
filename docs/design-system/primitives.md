# Interface primitives

Start with the installed shared UI components for buttons, inputs, menus, dialogs, and status feedback. In the React shell, `@jini-ai/ui-kit/react` supplies primitives such as `Button`, `TextField`, `Dialog`, and `Notice`. Check existing imports and public exports before choosing a component. Compose domain-specific patterns in the feature that owns them and keep behavior such as focus management in the shared primitive.

Build a form with persistent labels, a clear primary action, and a field error associated with the relevant input. Use links for navigation and buttons for actions. Give icon-only actions an accessible name. Keep destructive actions explicit and route assistant-initiated deletion through a visible approval card.

Verify keyboard navigation, focus return after dismissal, and loading, empty, error, and disabled states. Use the [token roles](tokens.md) for visual variants.
