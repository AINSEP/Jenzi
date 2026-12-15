-- Dedicated single-owner execution credential table, adapted from Tovu migration 0012_secrets_vault.
CREATE TABLE IF NOT EXISTS secrets_vault (
  workspace_id TEXT NOT NULL, id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind = 'personal-execution'),
  owner_key TEXT NOT NULL CHECK(owner_key = 'jenzi'), principal_id TEXT NOT NULL,
  binding TEXT, provider TEXT NOT NULL CHECK(provider IN (__FIXED_PROVIDER_IDS__)),
  label TEXT NOT NULL, is_default INTEGER NOT NULL CHECK(is_default IN (0,1)),
  revision INTEGER NOT NULL CHECK(revision > 0),
  sealed_key_id TEXT NOT NULL, sealed_ciphertext TEXT NOT NULL,
  sealed_nonce TEXT NOT NULL, sealed_alg TEXT NOT NULL,
  last4 TEXT, token_length INTEGER CHECK(token_length IS NULL OR token_length >= 0),
  meta TEXT NOT NULL CHECK(json_valid(meta)),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  PRIMARY KEY(workspace_id,id), UNIQUE(workspace_id,kind,principal_id)
);
