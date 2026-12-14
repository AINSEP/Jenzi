import { autoIdColumnSql, type KyselyKernel } from '@jini-ai/db/kernel';
import { executeDdl, runMigrations, sourceChecksum } from '@jini-ai/db/migrate';

export const outboxTables = { outboxEvents: 'outbox_events' } as const;

// Tovu schema.sqlite.ts outboxEvents. Keep this step immutable after it ships.
const outboxDdl = `CREATE TABLE ${outboxTables.outboxEvents} (
  id text PRIMARY KEY NOT NULL,
  workspace_id text NOT NULL,
  event_json text NOT NULL,
  status text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at text NOT NULL,
  last_error text,
  created_at text NOT NULL
);
CREATE INDEX idx_outbox_events_claim ON ${outboxTables.outboxEvents} (status, next_attempt_at);`;

// Staff-only identity tables from Tovu schema.sqlite.ts. No visitor credentials share these tables.
const ownerDdl = `CREATE TABLE principals (
  id text PRIMARY KEY NOT NULL, workspace_id text NOT NULL, kind text NOT NULL, display_name text NOT NULL,
  status text NOT NULL, disabled_at text, created_at text NOT NULL
);
CREATE TABLE identity_users (
  principal_id text PRIMARY KEY NOT NULL, workspace_id text NOT NULL, username text NOT NULL,
  email text, password_hash text NOT NULL, last_login_at text, version integer NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX idx_identity_users_workspace_username ON identity_users (workspace_id, username);
CREATE TABLE sessions (
  id text PRIMARY KEY NOT NULL, workspace_id text NOT NULL, principal_id text NOT NULL, token_hash text NOT NULL,
  created_at text NOT NULL, expires_at text NOT NULL, revoked_at text, ip text, user_agent text
);
CREATE UNIQUE INDEX idx_sessions_workspace_token_hash ON sessions (workspace_id, token_hash);
CREATE TABLE roles (
  id text PRIMARY KEY NOT NULL, workspace_id text NOT NULL, name text NOT NULL,
  is_builtin integer NOT NULL, version integer NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX idx_roles_workspace_name ON roles (workspace_id, name);
CREATE TABLE policies (
  id text PRIMARY KEY NOT NULL, workspace_id text NOT NULL, name text NOT NULL, description text,
  is_builtin integer NOT NULL, is_frozen integer NOT NULL, version integer NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX idx_policies_workspace_name ON policies (workspace_id, name);
CREATE TABLE policy_permissions (
  id text PRIMARY KEY NOT NULL, workspace_id text NOT NULL, policy_id text NOT NULL,
  permission text NOT NULL, resource_type text, constraint_json text
);
CREATE INDEX idx_policy_permissions_workspace_policy ON policy_permissions (workspace_id, policy_id);
CREATE TABLE role_policies (
  id text PRIMARY KEY NOT NULL, workspace_id text NOT NULL, role_id text NOT NULL, policy_id text NOT NULL
);
CREATE INDEX idx_role_policies_workspace_role ON role_policies (workspace_id, role_id);
CREATE TABLE principal_roles (
  id text PRIMARY KEY NOT NULL, workspace_id text NOT NULL, principal_id text NOT NULL, role_id text NOT NULL
);
CREATE INDEX idx_principal_roles_workspace_principal ON principal_roles (workspace_id, principal_id);
CREATE TABLE principal_policies (
  id text PRIMARY KEY NOT NULL, workspace_id text NOT NULL, principal_id text NOT NULL, policy_id text NOT NULL
);
CREATE INDEX idx_principal_policies_workspace_principal ON principal_policies (workspace_id, principal_id);`;

// Tovu's Collections rows and audit histories. The generated sequence keeps the Jini dialect seam.
const collectionsDdl = `CREATE TABLE content_types (
  id text PRIMARY KEY NOT NULL, workspace_id text NOT NULL, key text NOT NULL, label text NOT NULL,
  fields_json text NOT NULL, status text NOT NULL, version integer NOT NULL, tombstoned_at text
);
CREATE UNIQUE INDEX content_types_workspace_key_unique ON content_types (workspace_id, key);
CREATE TABLE content_type_revisions (
  seq __AUTO_ID__, content_type_key text NOT NULL, workspace_id text NOT NULL, op text NOT NULL, state_json text NOT NULL,
  actor_id text NOT NULL, principal_kind text, delegated_by_workspace_id text, delegated_by_id text, recorded_at text NOT NULL
);
CREATE INDEX idx_content_type_revisions_workspace_key ON content_type_revisions (workspace_id, content_type_key, seq);
CREATE TABLE entries (
  id text PRIMARY KEY NOT NULL, workspace_id text NOT NULL, type text NOT NULL, slug text NOT NULL,
  status text NOT NULL, title text NOT NULL, body_json text, fields_json text NOT NULL, published_at text,
  created_at text NOT NULL, updated_at text NOT NULL, version integer NOT NULL, deleted_at text
);
CREATE UNIQUE INDEX entries_workspace_type_slug_unique ON entries (workspace_id, type, slug);
CREATE INDEX idx_entries_workspace ON entries (workspace_id, type);
CREATE TABLE entry_revisions (
  seq __AUTO_ID__, entry_id text NOT NULL, workspace_id text NOT NULL, op text NOT NULL, state_json text NOT NULL,
  actor_id text NOT NULL, delegated_by_workspace_id text, delegated_by_id text, recorded_at text NOT NULL
);
CREATE INDEX idx_entry_revisions_workspace_entry ON entry_revisions (workspace_id, entry_id, seq);`;

// Member credentials and sessions are never read through the owner's identity tables.
const membersDdl = `CREATE TABLE members (
  id text PRIMARY KEY NOT NULL, workspace_id text NOT NULL, email text NOT NULL, name text,
  email_verified_at text, credentials_revoked_at text, password_hash text, status text NOT NULL, note text,
  fields_json text, created_at text NOT NULL, updated_at text NOT NULL, version integer NOT NULL
);
CREATE UNIQUE INDEX members_workspace_email_unique ON members (workspace_id, email);
CREATE TABLE member_sessions (
  id text PRIMARY KEY NOT NULL, workspace_id text NOT NULL, member_id text NOT NULL, token_hash text NOT NULL,
  created_at text NOT NULL, expires_at text NOT NULL, revoked_at text, last_seen_at text, user_agent text, ip text
);
CREATE UNIQUE INDEX member_sessions_token ON member_sessions (workspace_id, token_hash);
CREATE INDEX member_sessions_member ON member_sessions (workspace_id, member_id);`;

export function migrateAppStore(kernel: KyselyKernel<unknown>) {
  return runMigrations(kernel, [{
    id: '0000_outbox', checksum: sourceChecksum({ text: outboxDdl }),
    up: next => executeDdl({ kernel: next, ddl: outboxDdl }),
  }, {
    id: '0001_owner_identity', checksum: sourceChecksum({ text: ownerDdl }),
    up: next => executeDdl({ kernel: next, ddl: ownerDdl }),
  }, {
    id: '0002_collections', checksum: sourceChecksum({ text: collectionsDdl }),
    up: next => executeDdl({ kernel: next, ddl: collectionsDdl.replaceAll('__AUTO_ID__', autoIdColumnSql({ dialect: next.dialect })) }),
  }, {
    id: '0003_members', checksum: sourceChecksum({ text: membersDdl }),
    up: next => executeDdl({ kernel: next, ddl: membersDdl }),
  }], { ledgerTable: 'jenzi_app_migrations', appName: 'Jenzi', historyCheck: 'ordered-prefix' });
}
