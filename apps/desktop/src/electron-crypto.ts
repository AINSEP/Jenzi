/**
 * @module electron-crypto
 *
 * The one file that imports `electron`'s `safeStorage` directly, wiring it to
 * `credential-vault.ts`'s injectable `VaultCrypto` port. Kept to a few lines and deliberately
 * untested, for the same reason `preload.ts` is untested: `electron`, required outside a process
 * Electron itself launched, resolves to a path string rather than its API surface, so nothing here
 * can run under a plain Node test process. `main.ts` is this module's only caller.
 */
import { safeStorage } from 'electron';

import type { VaultCrypto } from './credential-vault.js';

export const electronVaultCrypto: VaultCrypto = {
  isAvailable: () => safeStorage.isEncryptionAvailable(),
  encrypt: (plainText) => safeStorage.encryptString(plainText),
  decrypt: (cipherText) => safeStorage.decryptString(cipherText),
};
