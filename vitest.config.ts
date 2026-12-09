import { defineConfig } from "vitest/config";

// Tests live in each package's `__tests__/` dir, sibling to `src/` (never inside src/).
//
// `__tests__`, not `tests`: a previous pass moved these directories the other way to satisfy the
// glob below. That was backwards — the glob is one line and the convention is the thing worth
// keeping, so the glob moved instead.
export default defineConfig({
  test: {
    include: ["packages/**/__tests__/**/*.test.ts", "apps/**/__tests__/**/*.test.ts", "features/**/__tests__/**/*.test.ts"],
  },
});
