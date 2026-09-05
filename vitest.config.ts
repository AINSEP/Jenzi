import { defineConfig } from "vitest/config";

// Tests live in each package's `tests/` dir, sibling to `src/` (never inside src/).
// Convention borrowed from open-design's AGENTS.md.
export default defineConfig({
  test: {
    include: ["packages/**/tests/**/*.test.ts", "apps/**/tests/**/*.test.ts"],
  },
});
