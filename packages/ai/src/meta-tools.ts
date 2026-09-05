import type { ToolContext, ToolRegistry } from "@chassis/core";

/**
 * The ONLY two tools an LLM is given. Everything else is discovered.
 * This is the architectural answer to "don't overload the model with tools".
 *
 * Transports (MCP / AG-UI / webMCP) expose THESE two; the model searches, then calls.
 */
export function makeMetaTools(registry: ToolRegistry) {
  return {
    search_tools: {
      name: "search_tools",
      description:
        "Find tools by what you want to do (e.g. 'add a field to members', 'change theme color'). Returns tool names + input schemas. Call this before call_tool.",
      inputSchema: {
        type: "object",
        properties: { query: { type: "string" }, limit: { type: "number" } },
        required: ["query"],
      },
      handler: async (input: { query: string; limit?: number }) =>
        registry.search(input.query, input.limit ?? 8),
    },

    call_tool: {
      name: "call_tool",
      description: "Invoke a tool returned by search_tools, passing its input.",
      inputSchema: {
        type: "object",
        properties: { name: { type: "string" }, input: { type: "object" } },
        required: ["name"],
      },
      handler: async (input: { name: string; input?: Record<string, unknown> }, ctx: ToolContext) => {
        const tool = registry.get(input.name);
        if (!tool) throw new Error(`Unknown tool "${input.name}". Use search_tools first.`);
        // NOTE: permission enforcement belongs in the gateway filter-chain (TODO),
        // which checks tool.permissions against the principal before this runs.
        return tool.handler(input.input ?? {}, ctx);
      },
    },
  };
}
