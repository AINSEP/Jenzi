// jini-first: glue — the two Jenzi addresses an MCP sign-in loads as plain pages.
export const isMcpSignInPath = (path: string) => /^\/api\/admin\/v1\/workspaces\/[^/]+\/mcp-servers\/[^/]+\/oauth\/sign-in$/.test(path);
export const isMcpSignInReturnPath = (path: string) => /^\/api\/mcp-servers\/oauth\/callback\/[^/]+$/.test(path);
