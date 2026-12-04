import { readFileSync } from "node:fs";
import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

// This package's own version, read at build time for the Settings "About" tab
// (`lib/app-version.ts`/`vite-env.d.ts`'s `__TOVU_ADMIN_VERSION__`) — kept from Tovu's own
// vite.config.ts verbatim; the constant name is Tovu's, the value is just this package.json's.
const adminPackageVersion = (
  JSON.parse(readFileSync(path.resolve(__dirname, "package.json"), "utf8")) as { version: string }
).version;

const adminDevPort = 5373;

/** Keeps `admin-dev-origin.ts` aligned with the port Vite actually resolved, including a CLI
 * `--port` used by browser tests or a desktop-launched dev server. */
const injectAdminDevPort: Plugin = {
  name: "jenzi:admin-dev-port-define",
  config: (config) => ({
    define: {
      __TOVU_ADMIN_DEV_PORT__: JSON.stringify(String(config.server?.port ?? adminDevPort)),
    },
  }),
};

const redirectBareAdmin: Plugin = {
  name: "jenzi:redirect-bare-admin",
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      if (req.url !== "/admin" && !req.url?.startsWith("/admin?")) return next();
      res.writeHead(301, { Location: `/admin/${req.url.slice("/admin".length)}` });
      res.end();
    });
  },
};

export default defineConfig({
  base: "/admin/",
  define: {
    __TOVU_ADMIN_VERSION__: JSON.stringify(adminPackageVersion),
  },
  plugins: [injectAdminDevPort, redirectBareAdmin, react()],
  resolve: {
    // The `@jini-ai/*` deps are `npm link` symlinks into a sibling Jini checkout, and several of
    // them (`admin`, `chat`, `ui`) carry their own `node_modules/react` — mirrors Tovu's own
    // `apps/admin/vite.config.ts` and `apps/vibecoding/vite.config.ts` in this repo, which both hit and
    // documented this exact fix first. Without dedupe, a component rendered by one React instance
    // calls hooks against another instance's null dispatcher (`Cannot read properties of null
    // (reading 'useState')`).
    dedupe: ["react", "react-dom", "react/jsx-runtime", "react/jsx-dev-runtime"],
    alias: {
      "@": path.resolve(__dirname, "src"),
      // `use-theme-explore.hooks.ts` imports Tovu's own `resolveThemeLayout` via this alias, which
      // in Tovu points at a sibling `apps/website` package Jenzi does not have. The resolver itself
      // is pure and Tovu-agnostic, so it was copied verbatim to `src/lib/theme-layout.ts` (see that
      // file's own port note) rather than dragging in `apps/website` — this alias keeps the hook's
      // import statement unchanged.
      "@tovu/theme-layout": path.resolve(__dirname, "src/lib/theme-layout.ts"),
      // Jenzi does not have Tovu's website package, so the pure publish ceremony contract is kept
      // beside the Admin client while retaining the upstream import path.
      "@tovu/publish-content-ui": path.resolve(__dirname, "src/lib/publish-content-ui/index.ts"),
    },
  },
  server: {
    // Tovu's admin uses :5173, `apps/vibecoding` in this repo uses :5273 — :5373 keeps this port from
    // colliding with either.
    port: adminDevPort,
    strictPort: true,
    // Vite resolves a symlink to its real path before checking `fs.allow`, so serving any package
    // asset a browser fetches at runtime (e.g. RemixIcon's `import.meta.url`-relative font/CSS)
    // needs that real path allow-listed too, or Vite 403s it under `/@fs/` — same fix `apps/vibecoding`
    // and Tovu's own `apps/admin` already carry.
    fs: { allow: [__dirname, path.resolve(__dirname, "../../../Jini")] },
  },
});
