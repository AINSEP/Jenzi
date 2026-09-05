import { describe, it, expect } from "vitest";
import { ProviderRegistry, type Provider } from "../src/provider.js";
import type { AnyPort, Capability, DbPort } from "../src/ports.js";

const fakeDb: DbPort = {
  capability: "db",
  async query() {
    return [];
  },
  async exec() {
    return 0;
  },
};

function dbProvider(id: string): Provider {
  return {
    manifest: { id, capabilities: ["db"] },
    port(cap: Capability): AnyPort {
      if (cap !== "db") throw new Error(`no ${cap}`);
      return fakeDb;
    },
  };
}

describe("ProviderRegistry", () => {
  it("registers a provider and resolves its capability", () => {
    const r = new ProviderRegistry();
    r.register(dbProvider("sqlite"));
    expect(r.has("db")).toBe(true);
    expect(r.get("db")).toBe(fakeDb);
  });

  it("describes active capabilities and their providers", () => {
    const r = new ProviderRegistry();
    r.register(dbProvider("sqlite"));
    expect(r.describe()).toEqual([{ capability: "db", provider: "sqlite" }]);
  });

  it("throws when a capability has no provider", () => {
    const r = new ProviderRegistry();
    expect(() => r.get("auth")).toThrow(/No provider registered/);
  });

  it("enforces the conformance check (declared cap must match the port)", () => {
    const liar: Provider = {
      manifest: { id: "liar", capabilities: ["auth"] },
      // declares auth but returns a db port
      port: () => fakeDb,
    };
    const r = new ProviderRegistry();
    expect(() => r.register(liar)).toThrow(/declared "auth" but its port reports "db"/);
  });

  it("keeps the first provider active for a capability", () => {
    const r = new ProviderRegistry();
    r.register(dbProvider("sqlite"));
    r.register(dbProvider("turso"));
    expect(r.describe()).toEqual([{ capability: "db", provider: "sqlite" }]);
  });
});
