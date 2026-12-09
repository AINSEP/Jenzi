# Jenzi: command-surface standard (opinion, from Jenzi code)

**What made Jenzi cheap:** Jenzi never had its own command type. Every command is already a Jini `ToolRegistration`, built with `createToolRegistry` from `@jini-ai/core`. The search and describe catalog is Jini's own (`buildToolCatalogQuery` plus the memory store, `features/chat/src/server/agent.ts:52`), and the HTTP routes are Jini's `toolCatalogRoutes`. Switching meant adopting four tool names. Nothing needed adapting.

## 1. The file I'd want to write

```ts
// apps/shell/server/commands.ts
import { createCommandSurface } from '@jini-ai/mcp';
export const surface = createCommandSurface({
  commands: [...projectCommands, ...terminalCommands, ...integrationCommands],
  dispatch: ({ toolId, input, context }) => executor.execute(toolId, input, context),
  admit:    ({ toolId, context }) => context.allowed.has(toolId),
});
// then: mount(surface) for MCP and surface.providerTools for API-key turns
```

**Jini should own:**
- the catalog, which addition 1 covers;
- the per-run scoping;
- the MCP mount;
- the provider-loop wiring;
- the "use search_tools first" instruction text.

## 2. Glue in Jenzi that Jini should take over

- **`features/chat/src/server/agent.ts`.** Three pieces:
  - `toolCatalog()`, lines ~52–59, is boilerplate that passes Jini's defaults straight back to Jini;
  - `bindHostedTools`, lines ~495–510, rebuilds a registry for each run just to filter by scope; with `admit` and `context` this goes away;
  - the hand-written instruction string at line ~100.
- **`apps/shell/server/ainsep-bridge.ts`** (78 lines). It merges browser-tool hits into search results, re-sorts and re-limits them, and hides the browser gate tools. Jini should accept several catalog sources, for example `catalog: [app, browser]`, and merge them itself.
- **`apps/shell/server/composition/installed-extension-tools.ts`** (120 lines). It overrides `has` and `list` through setters so installed skills and MCP tools can join the live registry. Jini should allow live registration that rebinds automatically.
- **`features/ai-providers/src/turn.ts`** (51 lines) builds API-key turns by hand. That's what `surface.providerTools` is for.

## 3. Jini helper or adapt our own registry?

Make commands Jini commands from the start. Jenzi shows that once the app's registry *is* Jini's, the switch costs nothing. Adapting each app's registry means writing a translation layer in every app, and drift comes back. The trade-off is that an app has to move its command type once. Keep a single shape, `ToolRegistration` or `commandFromZod`, and no second `defineCommand` alongside it.

## 4. Examples

- **App-owned commands:** authored next to the schema with `commandFromZod`, and checked when the surface binds. For Jenzi these are mostly hand-written JSON schemas in `apps/shell/server/project-tools.ts`, so either convert them to Zod or set `inputExample` directly.
- **Federated, plugin and MCP tools** (`features/integrations`, `features/plugins`, `apps/shell/server/ainsep-tools.ts`): generated with `exampleFromJsonSchema`.
- **Recording real successful calls:** later, not now.
- **Strictness:** fail binding for app-owned commands; warn and fall back to a generated example for third-party ones. In CI, add a test that every app command has an authored example.

## 5. The five planned 0.7.10 additions

| # | Addition | Verdict |
| --- | --- | --- |
| 1 | Optional catalog | **Keep.** Also accept a list of sources, which removes `ainsep-bridge.ts`. Drop the `keywords` map until a test shows it's needed. |
| 2 | `commandFromZod` | **Keep.** |
| 3 | `exampleFromJsonSchema` | **Keep.** |
| 4 | Refusal shape | **Keep, one form only.** Choose the return value *or* the thrown error, not both. |
| 5 | `context` per call | **Keep.** This is what removes `bindHostedTools`. |

**Missing:**
- (a) live add and remove without rebuilding the whole surface;
- (b) a stock instruction string;
- (c) a conformance test any app can import, which asserts four tool names only, every command has a valid example, and no app-made meta tools.
