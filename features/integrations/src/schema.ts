// Fresh profile tables for Jini's SqlExternalMcpServerRepo and SqlSecretsVaultRepo.
// Derived from Tovu's 0012_secrets_vault migration and 0042 version column, without its site history.
export const integrationsSchema = `
CREATE TABLE IF NOT EXISTS secrets_vault (
  workspace_id TEXT NOT NULL, id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('mcp-env','mcp-auth')),
  owner_key TEXT NOT NULL, principal_id TEXT CHECK(principal_id IS NULL),
  binding TEXT, provider TEXT, label TEXT NOT NULL, is_default INTEGER NOT NULL CHECK(is_default IN (0,1)),
  revision INTEGER NOT NULL CHECK(revision > 0),
  sealed_key_id TEXT, sealed_ciphertext TEXT, sealed_nonce TEXT, sealed_alg TEXT,
  last4 TEXT, token_length INTEGER CHECK(token_length IS NULL OR token_length >= 0),
  meta TEXT NOT NULL CHECK(json_valid(meta) AND json_type(meta) = 'object'),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  PRIMARY KEY(workspace_id,id),
  CHECK((sealed_key_id IS NULL AND sealed_ciphertext IS NULL AND sealed_nonce IS NULL AND sealed_alg IS NULL)
     OR (sealed_key_id IS NOT NULL AND sealed_ciphertext IS NOT NULL AND sealed_nonce IS NOT NULL AND sealed_alg IS NOT NULL)),
  CHECK(last4 IS NULL OR (token_length IS NOT NULL AND token_length >= 12 AND length(last4) = 4))
);
CREATE TABLE IF NOT EXISTS external_mcp_servers (
  workspace_id TEXT NOT NULL, server_id TEXT NOT NULL, label TEXT, provisioned_by_plugin_id TEXT,
  transport TEXT NOT NULL CHECK(transport = 'streamable_http'), auth_mode TEXT NOT NULL CHECK(auth_mode = 'none'),
  enabled INTEGER NOT NULL CHECK(enabled IN (0,1)), command TEXT, url TEXT NOT NULL, args TEXT,
  allowed_tool_names TEXT, write_allowed_tool_names TEXT, write_grants_updated_by_principal_id TEXT,
  write_grants_updated_at TEXT, env_names TEXT, env_secret_id TEXT CHECK(env_secret_id IS NULL),
  oauth_secret_id TEXT CHECK(oauth_secret_id IS NULL), oauth_provider_id TEXT, oauth_grant TEXT, oauth_client_id TEXT,
  oauth_endpoints_json TEXT, oauth_scopes_json TEXT, oauth_status TEXT, oauth_expires_at TEXT,
  oauth_token_env_name TEXT, oauth_refresh_lease_until TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1 CHECK(version > 0),
  PRIMARY KEY(workspace_id,server_id),
  FOREIGN KEY(workspace_id,env_secret_id) REFERENCES secrets_vault(workspace_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(workspace_id,oauth_secret_id) REFERENCES secrets_vault(workspace_id,id) ON DELETE RESTRICT
);
`;
