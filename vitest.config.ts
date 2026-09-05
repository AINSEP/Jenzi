import path from "node:path";
import { defineConfig } from "vitest/config";

// Tests live in each package's `tests/` dir, sibling to `src/` (never inside src/).
// Convention borrowed from open-design's AGENTS.md.
export default defineConfig({
  resolve: {
    alias: {
      // `apps/admin` addresses its own `src/` as `@/` (see `apps/admin/vite.config.ts`), and a test
      // importing anything under `features/` pulls that alias in transitively. Without it here the
      // `apps/**/tests/**` glob above can only ever run tests over modules with no internal
      // imports, which is not a useful subset. `apps/studio` declares no `@` alias of its own, so
      // `@/` means one thing repo-wide.
      "@": path.resolve(__dirname, "apps/admin/src"),
    },
  },
  test: {
    include: ["packages/**/tests/**/*.test.ts", "apps/**/tests/**/*.test.ts"],
  },
});
