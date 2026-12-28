import { SecureStorage } from '@aparajita/capacitor-secure-storage';
import { invoke, isTauri } from '@tauri-apps/api/core';

const KEY_PREFIX = 'skychat_';

// Set once per app lifetime. Module-level flag survives across calls
// within the same JS context.
let prefixReady = false;

/** Names of what the Tauri app keeps in the system's key store, which cannot be asked for them. */
const TAURI_NAMES = 'tauri.secrets';
const tauriNames = (): string[] => JSON.parse(localStorage.getItem(TAURI_NAMES) ?? '[]') as string[];
const keepTauriNames = (names: string[]): void => localStorage.setItem(TAURI_NAMES, JSON.stringify(names));

async function ensurePrefix(): Promise<void> {
  if (prefixReady) return;
  await SecureStorage.setKeyPrefix(KEY_PREFIX);
  prefixReady = true;
}

// ── Public API ──────────────────────────────────────────────────────────────
// Used by NativeKeyStore (cache keys) and, in later phases, by BackupService
// (Master Key, Backup Key) — any code that needs Android Keystore / iOS Keychain.
// All keys are stored under the 'skychat_' prefix in the native secure store.
// Convention:
//   cache:{userDid}:{deviceId}   → AES cache key (this file)
//   master-key:{userDid}         → Master Key bytes (BackupService, Phase 3)
//   backup-key:{userDid}         → Backup Key bytes (BackupService, Phase 3)

// Grouped under one object (not individual named exports) so it can be
// spied on in tests -- a real ES module namespace's bindings are
// non-configurable/non-writable by spec, which makes spyOn() fail on
// individually-exported functions regardless of bundler.
export const nativeSecureStorage = {
  async nativeSetBytes(key: string, bytes: Uint8Array): Promise<void> {
    if (isTauri()) {
      keepTauriNames([...new Set([...tauriNames(), key])]);
      return invoke('secret_set', { key, value: bytesToBase64(bytes) });
    }
    await ensurePrefix();
    await SecureStorage.set(key, bytesToBase64(bytes));
  },

  async nativeGetBytes(key: string): Promise<Uint8Array<ArrayBuffer> | null> {
    if (!isTauri()) await ensurePrefix();
    const stored = isTauri() ? await invoke<string | null>('secret_get', { key }) : await SecureStorage.get(key, false) as string | null;
    return stored ? base64ToBytes(stored) : null;
  },

  async nativeRemoveItem(key: string): Promise<void> {
    if (isTauri()) {
      await invoke('secret_remove', { key });
      return keepTauriNames(tauriNames().filter(name => name !== key));
    }
    await ensurePrefix();
    await SecureStorage.remove(key);
  },

  async nativeRemoveStartingWith(start: string): Promise<void> {
    if (isTauri()) {
      for (const key of tauriNames()) if (key.startsWith(start)) await this.nativeRemoveItem(key);
      return;
    }
    await ensurePrefix();
    for (const key of await SecureStorage.keys()) if (key.startsWith(start)) await SecureStorage.remove(key);
  },
};

// ── Helpers ─────────────────────────────────────────────────────────────────

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  bytes.forEach(b => { binary += String.fromCharCode(b); });
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes  = new Uint8Array(binary.length) as Uint8Array<ArrayBuffer>;
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}
