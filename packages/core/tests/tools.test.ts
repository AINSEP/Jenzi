import { describe, it, expect } from "vitest";
import { ToolRegistry, type Tool } from "../src/tools.js";

function makeTool(name: string, description: string, pkg = "@chassis/db"): Tool {
  return {
    name,
    description,
    inputSchema: { type: "object" },
    source: { package: pkg },
    async handler() {
      return { ok: true, name };
    },
  };
}

describe("ToolRegistry", () => {
  it("registers and retrieves a tool", () => {
    const r = new ToolRegistry();
    r.register(makeTool("db.addField", "Add a field to a resource"));
    expect(r.size()).toBe(1);
    expect(r.get("db.addField")?.name).toBe("db.addField");
  });

  it("rejects duplicate registration", () => {
    const r = new ToolRegistry();
    r.register(makeTool("db.list", "List rows"));
    expect(() => r.register(makeTool("db.list", "dupe"))).toThrow(/already registered/);
  });

  it("search ranks matches and omits handlers", () => {
    const r = new ToolRegistry();
    r.register(makeTool("db.addField", "Add a new field/column to a resource"));
    r.register(makeTool("theme.setColor", "Change a theme color token", "@chassis/themes"));
    const hits = r.search("add a field");
    expect(hits[0]?.name).toBe("db.addField");
    // descriptor must not leak the handler
    expect((hits[0] as Record<string, unknown>).handler).toBeUndefined();
  });

  it("returns nothing for an unrelated query", () => {
    const r = new ToolRegistry();
    r.register(makeTool("db.addField", "Add a field"));
    expect(r.search("deploy to vercel")).toHaveLength(0);
  });

  it("unregisters a whole package (sync on plugin disable)", () => {
    const r = new ToolRegistry();
    r.register(makeTool("db.addField", "Add a field", "@chassis/db"));
    r.register(makeTool("pay.createPlan", "Create a billing plan", "@chassis/payments"));
    r.unregisterPackage("@chassis/db");
    expect(r.size()).toBe(1);
    expect(r.get("db.addField")).toBeUndefined();
    expect(r.get("pay.createPlan")).toBeDefined();
  });
});
