export type AgentPluginErrorCode =
  | 'AGENT_PLUGIN_INVALID_MANIFEST' | 'AGENT_PLUGIN_UNSAFE_ARCHIVE' | 'AGENT_PLUGIN_NOT_INSTALLED' | 'AGENT_PLUGIN_NOT_UNINSTALLABLE'
  | 'AGENT_PLUGIN_ENABLED' | 'AGENT_PLUGIN_LINKED' | 'AGENT_PLUGIN_ID_CONFLICT' | 'AGENT_PLUGIN_TOO_LARGE' | 'AGENT_PLUGIN_INSTALL_FAILED';

/** Every refusal carries a stable code the tool result and the page can branch on. */
export class AgentPluginError extends Error {
  readonly code: AgentPluginErrorCode;
  constructor(code: AgentPluginErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'AgentPluginError';
    this.code = code;
  }
}
