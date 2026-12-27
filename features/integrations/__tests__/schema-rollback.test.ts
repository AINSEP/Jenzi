import { expect, it } from 'vitest';
import { migrateIntegrationsSchema } from '../src/schema.ts';

it('reports why the upgrade failed when SQLite has already rolled the transaction back', () => {
  const db = {
    prepare: () => ({ get: () => ({ sql: "CHECK(auth_mode = 'none')" }) }),
    exec(sql: string) {
      if (sql.startsWith('ALTER')) throw new Error('database or disk is full');
      if (sql === 'ROLLBACK') throw new Error('cannot rollback - no transaction is active');
    },
  };
  expect(() => migrateIntegrationsSchema(db)).toThrow('database or disk is full');
});
