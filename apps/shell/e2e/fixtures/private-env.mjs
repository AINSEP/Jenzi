import { randomBytes } from 'node:crypto';

// Report synthetic key names only. The owner’s real environment never belongs in a test receipt.
export const privateKeys = ['CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_PRIVATE_FIXTURE', 'JENZI_SECRETS_KEY', 'JENZI_INTEGRATIONS_KEY', 'JENZI_FIXTURE_PRIVATE_TOKEN'];

export function seedPrivateEnv(t) {
  for (const key of privateKeys) {
    const prior = process.env[key];
    process.env[key] = randomBytes(32).toString('hex');
    t.after(() => { if (prior === undefined) delete process.env[key]; else process.env[key] = prior; });
  }
}
