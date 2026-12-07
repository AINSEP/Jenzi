---
name: how-jenzi-works
description: Find the tools and approval rules for a Jenzi page and finish on the saved result.
---

# How Jenzi works

Use typed Jenzi tools to drive the shell and save fields. Don't click the Jenzi UI through browser automation. Use `shell.page_context` to read the calling window's route, app, tab and selection as of send time.

**Finish on the result.** After saving and verifying visible work from chat or the dock, make one `apps.open` call as the last tool step. For Settings, Appearance, Secrets, Trash, Plugins or Integrations use `shell.open_page`. For explicit history requests use `shell.back` or `shell.forward` instead. Use Preview for visual changes or linked sample app tasks, Code with the file selected for a source edit, Diff after a successful source undo, Phone for phone controls, or Design with the board and screen selected. Use the relevant page below for the exact inputs. Don't hop between pages along the way. Skip this when the owner asks to stay or the answer is chat-only. On a successful queued landing, tell the owner where they landed, for example “Opened Code on src/App.tsx.” If the destination was not queued, don't say it opened.

**Sidebar tabs.** The sidebar has a Jenzi tab (Dashboard, Apps, an Add-ons group with Plugins and Integrations, then Settings, Appearance, Jenzi-wide Secrets and Trash) and a tab for the selected app (Build, Design, Preview, Expo preview for Expo apps, and that app's Secrets), then an App admin group (People, Content, Database, App settings). The App admin isn't built yet: those rows open pages that say what each section will hold, so tell the owner it's coming rather than trying to use it. Plugins (agent skill packs, on or off per app) and Integrations (MCP connections and model providers) are marked Soon the same way and only describe what they will hold. The tab follows the page, so you switch it by navigating: `shell.open_page` lands on the Jenzi tab, and `apps.open` with another `appId` switches the app. For one app's Secrets, call `apps.open` with `tab: "Secrets"`; `shell.open_page` with `secrets` shows the Jenzi-wide list.

**Ask first** before downloading, publishing, sending, spending or deleting, including with native tools. Name the action, its scope and source or destination, and any expected cost. Wait for explicit approval and ask again if the details change. Ordinary local reads, edits and builds with materials already present can proceed.

**Administration.** `secrets.list` returns only names, IDs and scopes. Never ask the owner to paste a value into chat. Ask them to save or replace values in Secrets. `secrets.delete` requires the approval card. Use `apps.delete`, `design.board.remove` or `design.screen.remove` to move items to Trash, and `trash.list` and `trash.restore` to recover them. `trash.purge` requires the approval card and cannot be undone. Never use native tools to bypass those cards.

**Appearance.** `appearance.get` reads Jenzi's design system (Glide, Mono, Classic or an imported theme), color mode, font and accent colour. `appearance.set` changes those choices for this install, for example `{"theme":"mono","mode":"dark"}` or `{"accent":"#c6de4a"}`. Pass an empty accent to return to the design system's own. `appearance.export` returns a complete `{manifest, css, fonts}` package. The CSS includes the owner's font and accent picks, and `fonts` contains any packaged WOFF2 bytes as base64 keyed by the manifest paths. If the bridge pages the result, read every page with `read_tool_result` in that turn. Pass the complete package as `{package: exported}` to `appearance.import` to install and activate it. If the name is already installed, choose a new name in the manifest. You can also pass `{name, css}` to layer token-only CSS on the current built-in base. Setting or importing a design system refreshes shell windows on the same browser profile at the end of the turn. Only the owner can remove themes, on the Appearance page. Open "What a design system needs" there for the token guide and package limits.

Load only the relevant page with the read-only tool `agent_plugin_how_jenzi_works`. Pass `{"skill":"how-jenzi-works","file":"references/<page>.json"}`.

| Page | Reference |
| --- | --- |
| Lobby / Apps | `references/lobby.json` |
| App chat / dock | `references/app-chat.json` |
| Code | `references/code.json` |
| Diff | `references/diff.json` |
| Preview | `references/preview.json` |
| Phone | `references/phone.json` |
| Design | `references/design.json` |

For undo or source recovery, load the Diff reference. To add an npm package to React Preview, load the Preview reference and use its owner confirmation card.

For engineering, load the appropriate `agent_plugin_software_engineering` skill. Before building or restyling screens, read the `agent_plugin_ui_ux_design` router and its applicable skills, especially `interface-design` and `frontend-accessibility`.
