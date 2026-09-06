/**
 * A fake `VaultCrypto` for tests — no dependency on Electron's `safeStorage`, which is unavailable
 * (and, per `electron-crypto.ts`'s header, unimportable in any useful form) outside a process
 * Electron itself launched. The "encryption" here is a reversible tag, deliberately not real
 * cryptography: these tests are about `credential-vault.ts`'s own logic (serialization, atomic
 * persistence, the outside-sites guard), not about `safeStorage` itself.
 */
import type { VaultCrypto } from '../../src/credential-vault.ts';

const TAG = 'fake-encrypted:';

export function createFakeVaultCrypto(options: { readonly available?: boolean } = {}): VaultCrypto {
  const available = options.available ?? true;
  return {
    isAvailable: () => available,
    encrypt: (plainText) => Buffer.from(`${TAG}${plainText}`, 'utf8'),
    decrypt: (cipherText) => {
      const text = cipherText.toString('utf8');
      return text.startsWith(TAG) ? text.slice(TAG.length) : text;
    },
  };
}
