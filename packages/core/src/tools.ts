/**
 * ToolRegistry — the fix for "don't overload the LLM with every tool".
 *
 * Every package's `actions.ts` registers its tools here. The LLM is NOT given
 * all of them; it gets two meta-tools (`search_tools`, `call_tool`) and
 * discovers the rest on demand. 500 tools then cost ~2 tools of context.
 *
 * Search is keyword-scored for now; swap in sqlite-vec embeddings later WITHOUT
 * changing this interface (that's the point of keeping it a port).
 */

export interface ToolContext {
  // Filled in per request: principal, app, capability registry, etc.
  [key: string]: unknown;
}

export interface Tool {
  name: string;
  description: string;
  /** JSON Schema for the input (kept loose in the prototype). */
  inputSchema: Record<string, unknown>;
  /** Which capability/provider/package this came from — used for filtering & sync. */
  source: { package: string; capability?: string; provider?: string };
  /** Permissions the caller must hold; enforced by the gateway, not here. */
  permissions?: string[];
  handler: (input: Record<string, unknown>, ctx: ToolContext) => Promise<unknown>;
}

/** What `search_tools` returns — schema WITHOUT the handler. */
export type ToolDescriptor = Omit<Tool, "handler">;

export class ToolRegistry {
  private tools = new Map<string, Tool>();

  register(tool: Tool): void {
    if (this.tools.has(tool.name)) {
      throw new Error(`Tool "${tool.name}" already registered`);
    }
    this.tools.set(tool.name, tool);
  }

  /** Called when a plugin/provider is disabled or upgraded — keeps the registry in sync. */
  unregister(name: string): void {
    this.tools.delete(name);
  }

  unregisterPackage(pkg: string): void {
    for (const [name, tool] of this.tools) {
      if (tool.source.package === pkg) this.tools.delete(name);
    }
  }

  get(name: string): Tool | undefined {
    return this.tools.get(name);
  }

  /** Keyword search over name + description. Returns ranked descriptors (no handlers). */
  search(query: string, limit = 8): ToolDescriptor[] {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    const scored: { tool: Tool; score: number }[] = [];
    for (const tool of this.tools.values()) {
      const hay = `${tool.name} ${tool.description}`.toLowerCase();
      let score = 0;
      for (const t of terms) if (hay.includes(t)) score += hay.indexOf(t) === 0 ? 2 : 1;
      if (score > 0) scored.push({ tool, score });
    }
    return scored
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map(({ tool }) => descriptorOf(tool));
  }

  list(): ToolDescriptor[] {
    return [...this.tools.values()].map(descriptorOf);
  }

  size(): number {
    return this.tools.size;
  }
}

function descriptorOf(tool: Tool): ToolDescriptor {
  const { handler: _handler, ...rest } = tool;
  return rest;
}
