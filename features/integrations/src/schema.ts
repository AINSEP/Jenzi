// Profile tables for Jini's SqlExternalMcpServerRepo and SqlSecretsVaultRepo.
// Derived from Tovu's 0012_secrets_vault migration and 0042 version column, without its site history.
const serversTable = `CREATE TABLE IF NOT EXISTS external_mcp_servers (
  workspace_id TEXT NOT NULL, server_id TEXT NOT NULL, label TEXT, provisioned_by_plugin_id TEXT,
  transport TEXT NOT NULL CHECK(transport = 'streamable_http'), auth_mode TEXT NOT NULL CHECK(auth_mode IN ('none','oauth')),
  enabled INTEGER NOT NULL CHECK(enabled IN (0,1)), command TEXT, url TEXT NOT NULL, args TEXT,
  allowed_tool_names TEXT, write_allowed_tool_names TEXT, write_grants_updated_by_principal_id TEXT,
  write_grants_updated_at TEXT, env_names TEXT, env_secret_id TEXT CHECK(env_secret_id IS NULL),
  oauth_secret_id TEXT, oauth_provider_id TEXT, oauth_grant TEXT, oauth_client_id TEXT,
  oauth_endpoints_json TEXT, oauth_scopes_json TEXT, oauth_status TEXT, oauth_expires_at TEXT,
  oauth_token_env_name TEXT, oauth_refresh_lease_until TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1 CHECK(version > 0),
  PRIMARY KEY(workspace_id,server_id),
  FOREIGN KEY(workspace_id,env_secret_id) REFERENCES secrets_vault(workspace_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(workspace_id,oauth_secret_id) REFERENCES secrets_vault(workspace_id,id) ON DELETE RESTRICT
);
`;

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
${serversTable}`;

// Profiles made before sign-in support refuse 'oauth' rows. SQLite cannot change a CHECK, so copy the table.
export function migrateIntegrationsSchema(db: { exec(sql: string): void; prepare(sql: string): { get(): unknown } }) {
  const current = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'external_mcp_servers'").get() as { sql?: string } | undefined;
  if (!current?.sql?.includes("auth_mode = 'none'")) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(`ALTER TABLE external_mcp_servers RENAME TO external_mcp_servers_before_sign_in;
${serversTable}INSERT INTO external_mcp_servers SELECT * FROM external_mcp_servers_before_sign_in;
DROP TABLE external_mcp_servers_before_sign_in;`);
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* SQLite may have rolled back already. Report the first error. */ }
    throw error;
  }
}

// jini-first: glue — remember the owner's choice about Jenzi's automatically added plugin connections.
export const pluginMcpDismissalSchema = `
CREATE TABLE IF NOT EXISTS plugin_mcp_dismissals (
  workspace_id TEXT NOT NULL, server_id TEXT NOT NULL, plugin_id TEXT NOT NULL,
  PRIMARY KEY(workspace_id, server_id, plugin_id)
);
CREATE TRIGGER IF NOT EXISTS remember_deleted_plugin_mcp
AFTER DELETE ON external_mcp_servers
WHEN OLD.provisioned_by_plugin_id IS NOT NULL
BEGIN
  INSERT OR IGNORE INTO plugin_mcp_dismissals VALUES (OLD.workspace_id, OLD.server_id, OLD.provisioned_by_plugin_id);
END;
`;
