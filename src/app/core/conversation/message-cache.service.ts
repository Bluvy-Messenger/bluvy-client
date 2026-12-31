import { Injectable } from '@angular/core';
import { Subject, Observable } from 'rxjs';
import { Capacitor } from '@capacitor/core';
import { isTauri } from '@tauri-apps/api/core';
import { TauriMessageStore } from './cache/tauri-message-store';
import type { IKeyStore, IMessageStore, EncryptedCacheRecord } from './cache/message-cache.types';
import { WebKeyStore }        from './cache/web-key-store';
import { WebMessageStore }    from './cache/web-message-store';
import { NativeKeyStore }     from './cache/native-key-store';
import { NativeMessageStore } from './cache/native-message-store';
import { nativeSecureStorage } from './cache/native-secure-storage';

import { CapacitorSQLite, SQLiteConnection } from '@capacitor-community/sqlite';
import type { CachedMessage, MessageCacheReadResult } from './conversation.types';
import { deleteDatabase } from '../infrastructure/delete-database.util';

export type { CachedMessage, MessageCacheReadResult } from './conversation.types';

@Injectable({ providedIn: 'root' })
export class MessageCacheService {
  private keyStore!: IKeyStore;
  private msgStore!: IMessageStore;

  private readonly _stored = new Subject<CachedMessage>();
  readonly stored$: Observable<CachedMessage> = this._stored.asObservable();

  // Tracks the scope for which the stores are initialized.
  // null = not yet initialized; non-null = initialized for that scope.
  // Scope changes (different user or device) trigger full re-initialization.
  private initializedScope: string | null = null;

  // In-flight initialization, shared across concurrent callers. Without this,
  // two near-simultaneous calls (e.g. SyncService's background backfill and a
  // conversation page opening) can both pass the initializedScope check before
  // either sets it, each build their own NativeMessageStore/SQLiteConnection,
  // and race to createConnection() on the same native 'skychat-cache' DB — the
  // loser throws "Connection skychat-cache already exists".
  private initPromise: Promise<void> | null = null;

  async initialize(userDid: string, deviceId: string): Promise<void> {
    const scope = `cache:${userDid}:${deviceId}`;
    if (this.initializedScope === scope) return;

    if (this.initPromise) {
      await this.initPromise.catch(() => {});
      return this.initialize(userDid, deviceId);
    }

    this.initPromise = (async () => {
      const sanitizedDid = userDid.replace(/[^a-zA-Z0-9]/g, '_');
      if (Capacitor.isNativePlatform()) {
        this.keyStore = new NativeKeyStore(); // Android Keystore / iOS Keychain
        this.msgStore = new NativeMessageStore(sanitizedDid);
      } else if (isTauri()) {
        this.keyStore = new NativeKeyStore(); // Credential Manager / Secret Service / Android Keystore
        this.msgStore = new TauriMessageStore(sanitizedDid);
      } else {
        this.keyStore = new WebKeyStore(sanitizedDid);    // WebCrypto + IndexedDB
        this.msgStore = new WebMessageStore(sanitizedDid);
      }

      // Sequential: WebMessageStore.initialize() creates the IDB schema first
      // so WebKeyStore.initialize() finds the DB already set up.
      await this.msgStore.initialize();
      await this.keyStore.initialize(scope);
      this.initializedScope = scope;
    })();

    try {
      await this.initPromise;
    } finally {
      this.initPromise = null;
    }
  }

  async clearAllForUser(userDid: string): Promise<void> {
    const sanitizedDid = userDid.replace(/[^a-zA-Z0-9]/g, '_');
    for (const key of Object.keys(localStorage).filter(key => key.startsWith(`read_up_to_cache:${userDid}:`))) localStorage.removeItem(key);

    // Close this store's own open connection first (production incident:
    // logging out while viewing a conversation left WebMessageStore's
    // connection open, so indexedDB.deleteDatabase() below fired onblocked
    // instead of onsuccess/onerror and never resolved -- hanging the whole
    // logout() chain silently, with no error, no navigation, no visible
    // failure). The onblocked handler below is a second layer of defense in
    // case some other connection (a second tab) is also holding it open.
    await this.msgStore?.close().catch(() => {});

    if (Capacitor.isNativePlatform()) {
      try {
        const sqlite = new SQLiteConnection(CapacitorSQLite);
        await sqlite.checkConnectionsConsistency().catch(() => {});
        const dbName = `skychat-cache-${sanitizedDid}`;
        const isConn = await sqlite.isConnection(dbName, false);
        if (isConn.result) {
          const conn = await sqlite.retrieveConnection(dbName, false);
          await conn.delete();
        } else {
          const conn = await sqlite.createConnection(dbName, false, 'no-encryption', 4, false);
          await conn.delete();
        }
        // Not in the database, unlike in a browser. One for each device id this phone has had.
        await nativeSecureStorage.nativeRemoveStartingWith(`cache:${userDid}:`);
      } catch (err) {
        console.error('[MessageCacheService] clearAllForUser SQLite error:', err);
        throw err; // the messages may still be there
      }
    } else {
      if (isTauri()) {
        await TauriMessageStore.erase(sanitizedDid);
        await nativeSecureStorage.nativeRemoveStartingWith(`cache:${userDid}:`);
      }
      // The Tauri app has it too: the outbox keeps its key there.
      const dbName = `skychat-message-cache-${sanitizedDid}`;
      await deleteDatabase(dbName);
    }

    if (this.initializedScope && this.initializedScope.includes(userDid)) {
      this.initializedScope = null;
    }
  }

  isInitialized(): boolean {
    return this.initializedScope !== null;
  }

  async store(message: CachedMessage): Promise<void> {
    const key    = await this.keyStore.getOrCreateKey();
    const record = await this.encryptMessage(message, key);
    await this.msgStore.put(record);
    this._stored.next(message);
  }

  async storeMany(messages: CachedMessage[]): Promise<void> {
    if (messages.length === 0) return;
    const key     = await this.keyStore.getOrCreateKey();
    const records = await Promise.all(messages.map(m => this.encryptMessage(m, key)));
    await this.msgStore.putMany(records);
    for (const m of messages) this._stored.next(m);
  }

  async exists(messageId: string): Promise<boolean> {
    return this.msgStore.has(messageId);
  }

  // Updates senderDid and isMine on an existing cached record. senderDid/isMine
  // live only inside the encrypted blob (see EncryptedCacheRecord), so this
  // decrypts, patches, and re-encrypts rather than touching a plaintext field.
  // Called by loadHistory() to fix records cached before migration 0004.
  // Returns true if the record was found and the value actually changed.
  async updateSenderDid(messageId: string, senderDid: string, isMine: boolean): Promise<boolean> {
    const key    = await this.keyStore.getOrCreateKey();
    const record = await this.msgStore.get(messageId);
    if (!record) return false;

    const current = await this.decryptRecord(record, key);
    if (current.senderDid === senderDid && current.isMine === isMine) return false;

    const updated = await this.encryptMessage({ ...current, senderDid, isMine }, key);
    await this.msgStore.put({ ...updated, id: messageId });
    return true;
  }

  async getMessages(
    conversationId: string,
    limit: number,
    excludeDeleted: boolean,
  ): Promise<MessageCacheReadResult> {
    const key     = await this.keyStore.getOrCreateKey();
    const records = await this.msgStore.queryByConversation(conversationId, limit);
    const messages: CachedMessage[] = [];
    const ids = new Set<string>();

    for (const record of records) {
      if (excludeDeleted && record.deletedAt !== null) continue;
      try {
        const msg = await this.decryptRecord(record, key);
        messages.push(msg);
        ids.add(record.id);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'OperationError') {
          await this.msgStore.delete(record.id);
          continue;
        }
        throw err;
      }
    }

    return { messages, ids };
  }

  async getMessagesPage(
    conversationId: string,
    afterCreatedAt: number,
    limit: number,
  ): Promise<CachedMessage[]> {
    const key     = await this.keyStore.getOrCreateKey();
    const records = await this.msgStore.queryByConversationPaged(conversationId, afterCreatedAt, limit);
    const messages: CachedMessage[] = [];
    for (const record of records) {
      try {
        messages.push(await this.decryptRecord(record, key));
      } catch (err) {
        if (err instanceof DOMException && err.name === 'OperationError') {
          await this.msgStore.delete(record.id);
          continue;
        }
        throw err;
      }
    }
    return messages;
  }

  async getById(messageId: string): Promise<CachedMessage | null> {
    const key    = await this.keyStore.getOrCreateKey();
    const record = await this.msgStore.get(messageId);
    if (!record) return null;
    return this.decryptRecord(record, key);
  }

  async getAllIds(conversationId: string): Promise<Set<string>> {
    const ids = await this.msgStore.queryAllIds(conversationId);
    return new Set(ids);
  }

  async getNewestId(conversationId: string): Promise<string | null> {
    return this.msgStore.queryNewestId(conversationId);
  }

  async softDelete(messageId: string): Promise<void> {
    await this.msgStore.updateDeletedAt(messageId, Date.now());
  }

  async hardDelete(messageId: string): Promise<void> {
    await this.msgStore.delete(messageId);
  }

  async clearAll(): Promise<void> {
    await this.msgStore.clear();
    await this.keyStore.clearKey();
  }

  // Root Cause #3 fallback (Phase 10, see AUDIT_02/04/05): after a conversation
  // is recreated, copies the old conversation's cached plaintext history into
  // the new conversation's local cache so the user sees one continuous thread
  // instead of an empty new conversation. This is pure local-cache copying —
  // no MLS or network involved, consistent with history rendering already
  // being independent of live MLS state (see AUDIT_01).
  //
  // The cache store's primary key is the message id alone (conversationId is
  // just an indexed field) -- reusing the source message's id unchanged would
  // not create a second row, it would silently MOVE the existing row (put()
  // upserts by id), emptying the old conversation's cache in the process. So
  // each copy gets a fresh, deterministic synthetic id derived from the
  // source id instead of the id itself, which also makes this idempotent:
  // calling it more than once (e.g. retried after a partial failure) recomputes
  // the same synthetic ids and the existing-id check skips them.
  async spliceHistory(fromConversationId: string, toConversationId: string): Promise<number> {
    const splicedId = (sourceId: string) => `spliced:${toConversationId}:${sourceId}`;

    const existingDestIds = await this.getAllIds(toConversationId);
    const BATCH = 200;
    let cursor = 0;
    let copied = 0;

    for (;;) {
      const page = await this.getMessagesPage(fromConversationId, cursor, BATCH);
      if (page.length === 0) break;

      const toCopy = page
        .filter(m => !existingDestIds.has(splicedId(m.id)))
        .map(m => ({ ...m, id: splicedId(m.id), conversationId: toConversationId }));

      if (toCopy.length > 0) {
        await this.storeMany(toCopy);
        copied += toCopy.length;
      }

      cursor = page[page.length - 1]!.createdAt;
      if (page.length < BATCH) break;
    }

    return copied;
  }

  async clearConversation(conversationId: string): Promise<void> {
    await this.msgStore.clearConversation(conversationId);
    localStorage.setItem(this.historyClearedKey(conversationId), String(Date.now()));
  }

  /** What the server deleted too. @returns how many were still here */
  async forget(conversationId: string, upTo: number): Promise<number> {
    return this.msgStore.clearConversation(conversationId, upTo);
  }

  // Watermark set by clearConversation(): gap-fill must not re-decrypt server
  // messages older than this — their MLS ratchet generation is already consumed.
  getHistoryClearedAt(conversationId: string): number | null {
    const raw = localStorage.getItem(this.historyClearedKey(conversationId));
    return raw === null ? null : Number(raw);
  }

  private historyClearedKey(conversationId: string): string {
    return 'history_cleared_' + conversationId;
  }

  /** The date up to which nothing is missing here. Knowing a message does not tell it: it may have come, or been written, before those missed. */
  getReadUpTo(conversationId: string): number | null {
    const raw = localStorage.getItem(this.readUpToKey(conversationId));
    return raw === null ? null : Number(raw);
  }

  setReadUpTo(conversationId: string, createdAt: number): void {
    localStorage.setItem(this.readUpToKey(conversationId), String(createdAt));
  }

  // By device: another account, or this one signed in again, has its own messages.
  private readUpToKey(conversationId: string): string {
    return `read_up_to_${this.initializedScope}_${conversationId}`;
  }

  // ── Private ────────────────────────────────────────────────────────────────

  private async encryptMessage(
    message: CachedMessage,
    key: CryptoKey,
  ): Promise<EncryptedCacheRecord> {
    const iv         = crypto.getRandomValues(new Uint8Array(12)) as Uint8Array<ArrayBuffer>;
    const plaintext  = new TextEncoder().encode(JSON.stringify(message));
    const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);

    return {
      id:                message.id,
      conversationId:    message.conversationId,
      encryptedBlob:     this.bytesToBase64(new Uint8Array(ciphertext)),
      iv:                this.bytesToBase64(iv),
      cacheVersion:      message.cacheVersion,
      encryptionVersion: message.encryptionVersion,
      undecryptable:     message.undecryptable,
      deletedAt:         message.deletedAt,
      createdAt:         message.createdAt,
      cachedAt:          message.cachedAt,
    };
  }

  private async decryptRecord(
    record: EncryptedCacheRecord,
    key: CryptoKey,
  ): Promise<CachedMessage> {
    const iv         = this.base64ToBytes(record.iv);
    const ciphertext = this.base64ToBytes(record.encryptedBlob);
    const plaintext  = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
    return JSON.parse(new TextDecoder().decode(plaintext)) as CachedMessage;
  }

  private bytesToBase64(bytes: Uint8Array): string {
    let binary = '';
    bytes.forEach(b => { binary += String.fromCharCode(b); });
    return btoa(binary);
  }

  private base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
    const binary = atob(value);
    const bytes  = new Uint8Array(binary.length) as Uint8Array<ArrayBuffer>;
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }
}
