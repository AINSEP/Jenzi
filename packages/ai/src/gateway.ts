/**
 * AI gateway — provider abstraction + BYOK credential boundary. STUB for now.
 *
 * Design (from the debate): same call site everywhere; only the credential
 * source and network path differ.
 *   - Local BYOK : key from OS keychain -> direct to vendor, no metering.
 *   - Hosted     : product token -> your gateway -> meter -> vendor (key never leaves cloud).
 *
 * A CredentialBroker EXECUTES privileged calls and returns results; it must
 * never hand a raw key to plugin/tool/model code. Build on the Vercel AI SDK
 * when wired up. MCP/A2A/AG-UI are transports layered on top — not core.
 */

export interface CredentialRef {
  provider: "anthropic" | "openai" | "openrouter";
  /** "keychain" (local BYOK) | "gateway" (hosted managed credits). */
  source: "keychain" | "gateway";
}

export interface Gateway {
  // TODO: generate(request, credentialRef) -> stream, with an in-process
  // filter chain (inlet: injection-scan, tool allow-list, redaction, rate-limit;
  // outlet: validation, metering, audit).
  readonly ready: boolean;
}

export const gatewayStub: Gateway = { ready: false };
