/** Why a registry or tool call failed; `code` is stable and safe to show to the AI. */
export type PluginErrorCode =
  | 'invalid-manifest' | 'path-escape' | 'missing-file' | 'conflict' | 'not-found' | 'enabled'
  | 'invalid-input' | 'unknown-tool' | 'install-failed' | 'plugin-disabled';

export class PluginError extends Error {
  readonly code: PluginErrorCode;
  constructor(code: PluginErrorCode, message: string) {
    super(message);
    this.name = 'PluginError';
    this.code = code;
  }
}
