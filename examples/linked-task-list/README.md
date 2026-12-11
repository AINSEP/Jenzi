# Fieldnotes — generated Web + Expo template

From the Jenzi checkout, install the pinned template batch if it is not already present:

```bash
cd examples/linked-task-list
npm ci --offline --ignore-scripts
```

On this machine the warm tarballs are in `$HOME/.jenzi/workspace/expo/npm-cache`; pass that path with `--cache` if needed. Use a supported Node version (22.13+, 24.3+ on the 24.x line, or 26+).

A cold npm cache needs the named batch in `package-lock.json` fetched before this works. Run `npm ci --ignore-scripts --prefer-offline` only after approving that fetch. Builds do not install dependencies. The shell's Playwright is separate, under `apps/shell`.

Start Jenzi from the repository root with `pnpm browser`. Open Apps → New app → **Web + Expo**, then open the new workspace's **Preview** tab. With the owner's defaults, the shell stays on 5410, linked preview assets on 5412, the disposable task API on 5414, and desktop CDP on 9420. For a second instance, use a separate data directory and port range, for example `JENZI_PORT=5415 JENZI_PORT_RANGE=5415-5419 JENZI_SHELL_DATA_DIR=/tmp/jenzi-scratch pnpm browser`. The shell port must be inside the range. Other listeners take free ports as needed. Allow two more ports for the phone QR (LAN gateway and Metro), one for single-target Expo, one for the agent bridge, and one for desktop CDP unless `JENZI_CDP_PORT` is set to an explicit port or `off`.

There is one Jenzi app ID, chat scope and Jini file-tree history for both views. **Preview** has a **Web | Phone** switch: **Web** shows the React app at full width, and **Phone** shows the QR code for the Expo app. Scan it from the same Wi-Fi network. When the agent opens the Phone panel for you, nothing is shared until you click **Start phone preview**. The linked build publishes the web page from one snapshot after Vite finishes successfully. Jenzi does not export the Expo app for the web. An editor save with a build error keeps the last successful preview visible while that shell session is running.

- `web/` is Vite/React with adapted shadcn New York primitives, Jini's theme CSS adapter, and Lucide icons.
- `mobile/` is Expo and runs on the phone in Expo Go or in a native simulator. Its screens use the universal `@expo/ui` components (SwiftUI on iPhone, Jetpack Compose on Android) first; `mobile/src/hooks.ts` holds the phone's state and styles.
- `core/` holds the domain rules, typed task port, state, hooks, orchestrator, error boundary, and one palette file. It never imports react-dom, React Native or Expo: `tsconfig.json` has no DOM, `oxlint.json` bans those imports, and both bundlers refuse them. Platform services reach core through the ports in `core/ports.ts`. Each face makes its own store and injects its own fetch-like client from `src/adapters.ts`. Telemetry starts as no-ops. The demo API is loopback-only and its seeded in-memory board resets when Jenzi restarts.

Add a task on the web and complete it on the phone. The other surface updates on the next poll. The **Appearance** choices still use a shared Board setting. To verify a single source change affects both, edit `maxTitleLength` in `core/logic.ts` and check the two input limits after the next build.

In the web preview, use **Web design** to compare **Ledger**, **Console**, **Pinboard** and **Original**. Switching does not reset the selected filter or a draft and does not change the Expo preview. Ledger opens by default. For a direct web preview URL, add `?design=console`, `?design=pinboard` or `?design=original` to open that design. Each candidate uses its own palette for the default Board appearance, labeled **Design palette** in that layout. Choosing **Light**, **Bold** or **Pastel** still applies the shared colors to both previews.

**Native iOS simulator.** Use the command surfaced by **Open on simulator/device** from the generated project's Files directory, after installing its locked npm batch. Run it while the shell holds the same source revision and the board API is available. The checked-in template uses Expo SDK 58. Provision a Mac with a supported Xcode and an installed iOS simulator runtime first. For a physical device, use the QR flow above, which shares the board over the LAN while the phone preview is running. [Expo SDK requirements](https://docs.expo.dev/versions/latest/)

The primitive component source is adapted from shadcn/ui New York v4 under the MIT license. [shadcn/ui registry](https://github.com/shadcn-ui/ui/tree/main/apps/v4/registry/new-york-v4/ui)
