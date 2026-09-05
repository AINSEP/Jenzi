import type { AnyPort, Capability, PortByCapability } from "./ports.js";

/**
 * A provider DECLARES the capabilities it implements (its manifest), then the
 * registry verifies each declared capability resolves to a real port.
 *
 * This is how the system "knows what Supabase can do": Supabase declares
 * ["db","auth","storage","realtime"]; SQLite declares ["db"]; Better Auth ["auth"].
 */
export interface ProviderManifest {
  id: string;
  capabilities: Capability[];
  /** JSON-schema-ish description of the provider's config (kept loose for now). */
  config?: Record<string, unknown>;
}

export interface Provider {
  manifest: ProviderManifest;
  /** Return the port instance for a capability this provider declared. */
  port(capability: Capability): AnyPort;
}

/**
 * Registry of installed providers, indexed by capability. The first provider
 * registered for a capability becomes the active one (config picks this later).
 */
export class ProviderRegistry {
  private active = new Map<Capability, Provider>();
  private all: Provider[] = [];

  register(provider: Provider): void {
    this.all.push(provider);
    for (const cap of provider.manifest.capabilities) {
      // Conformance check: the declared capability must resolve to a port.
      const p = provider.port(cap);
      if (p.capability !== cap) {
        throw new Error(
          `Provider "${provider.manifest.id}" declared "${cap}" but its port reports "${p.capability}"`,
        );
      }
      if (!this.active.has(cap)) this.active.set(cap, provider);
    }
  }

  /** Get the active port for a capability, typed precisely. */
  get<C extends Capability>(capability: C): PortByCapability[C] {
    const provider = this.active.get(capability);
    if (!provider) throw new Error(`No provider registered for capability "${capability}"`);
    return provider.port(capability) as PortByCapability[C];
  }

  has(capability: Capability): boolean {
    return this.active.has(capability);
  }

  /** What can the system currently do, and via whom. */
  describe(): { capability: Capability; provider: string }[] {
    return [...this.active.entries()].map(([capability, p]) => ({
      capability,
      provider: p.manifest.id,
    }));
  }
}
