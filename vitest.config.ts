import path from "node:path";
import { defineConfig } from "vitest/config";

// Tests live in each package's `__tests__/` dir, sibling to `src/` (never inside src/).
//
// `__tests__`, not `tests`: a previous pass moved these directories the other way to satisfy the
// glob below. That was backwards — the glob is one line and the convention is the thing worth
// keeping, so the glob moved instead.
export default defineConfig({
  resolve: {
    alias: {
      // `apps/admin` addresses its own `src/` as `@/` (see `apps/admin/vite.config.ts`), and a test
      // importing anything under `features/` pulls that alias in transitively. Without it here the
      // `apps/**/__tests__/**` glob above can only ever run tests over modules with no internal
      // imports, which is not a useful subset. `apps/vibecoding` declares no `@` alias of its own, so
      // `@/` means one thing repo-wide.
      "@": path.resolve(__dirname, "apps/admin/src"),
    },
  },
  test: {
    include: ["packages/**/__tests__/**/*.test.ts", "apps/**/__tests__/**/*.test.ts", "features/**/__tests__/**/*.test.ts"],
  },
});
