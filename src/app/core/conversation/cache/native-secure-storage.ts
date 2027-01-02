import { invoke } from '@tauri-apps/api/core';

/** Names of what the Tauri app keeps in the system's key store, which cannot be asked for them. */
const TAURI_NAMES = 'tauri.secrets';
const tauriNames = (): string[] => JSON.parse(localStorage.getItem(TAURI_NAMES) ?? '[]') as string[];
const keepTauriNames = (names: string[]): void => localStorage.setItem(TAURI_NAMES, JSON.stringify(names));

// ── Public API ──────────────────────────────────────────────────────────────
// The Tauri app's part of the system's key store: Credential Manager, Secret
// Service or Android Keystore.

// Grouped under one object (not individual named exports) so it can be
// spied on in tests -- a real ES module namespace's bindings are
// non-configurable/non-writable by spec, which makes spyOn() fail on
// individually-exported functions regardless of bundler.
export const nativeSecureStorage = {
  async nativeSetBytes(key: string, bytes: Uint8Array): Promise<void> {
    keepTauriNames([...new Set([...tauriNames(), key])]);
    await invoke('secret_set', { key, value: bytesToBase64(bytes) });
  },

  async nativeGetBytes(key: string): Promise<Uint8Array<ArrayBuffer> | null> {
    const stored = await invoke<string | null>('secret_get', { key });
    return stored ? base64ToBytes(stored) : null;
  },

  async nativeRemoveItem(key: string): Promise<void> {
    await invoke('secret_remove', { key });
    keepTauriNames(tauriNames().filter(name => name !== key));
  },

  async nativeRemoveStartingWith(start: string): Promise<void> {
    for (const key of tauriNames()) if (key.startsWith(start)) await this.nativeRemoveItem(key);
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
