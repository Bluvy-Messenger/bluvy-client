import Database from '@tauri-apps/plugin-sql';
import type { EncryptedCacheRecord, IMessageStore } from './message-cache.types';

const COLUMNS = ['id', 'conversation_id', 'encrypted_blob', 'iv', 'cache_version', 'encryption_version', 'undecryptable', 'deleted_at', 'created_at', 'cached_at'];
/** SQLite takes 32,766 values in one statement. */
const ROWS_AT_ONCE = 500;

type Row = Record<string, string | number | null>;

const open = (sanitizedDid: string): Promise<Database> => Database.load(`sqlite:skychat-cache-${sanitizedDid}.db`);

/** Messages of the Tauri app, already encrypted when they come here. */
export class TauriMessageStore implements IMessageStore {
  private db: Database | null = null;

  constructor(private readonly sanitizedDid: string) {}

  /** Empties an account's file: the plugin cannot delete it. */
  static async erase(sanitizedDid: string): Promise<void> {
    const db = await open(sanitizedDid);
    await db.execute('DROP TABLE IF EXISTS message_cache');
    await db.execute('VACUUM');
    await db.close(db.path);
  }

  async initialize(): Promise<void> {
    this.db = await open(this.sanitizedDid);
    await this.db.execute(`CREATE TABLE IF NOT EXISTS message_cache (
      id                 TEXT    PRIMARY KEY,
      conversation_id    TEXT    NOT NULL,
      encrypted_blob     TEXT    NOT NULL,
      iv                 TEXT    NOT NULL,
      cache_version      INTEGER NOT NULL,
      encryption_version INTEGER NOT NULL,
      undecryptable      INTEGER NOT NULL,
      deleted_at         INTEGER,
      created_at         INTEGER NOT NULL,
      cached_at          INTEGER NOT NULL
    )`);
    await this.db.execute('CREATE INDEX IF NOT EXISTS mc_conv_created ON message_cache(conversation_id, created_at)');
  }

  async put(record: EncryptedCacheRecord): Promise<void> {
    await this.putMany([record]);
  }

  async putMany(records: EncryptedCacheRecord[]): Promise<void> {
    for (let i = 0; i < records.length; i += ROWS_AT_ONCE) {
      const rows = records.slice(i, i + ROWS_AT_ONCE);
      const places = rows.map((_, row) => `(${COLUMNS.map((_, column) => `$${row * COLUMNS.length + column + 1}`).join(', ')})`);
      await this.db!.execute(
        `INSERT OR REPLACE INTO message_cache (${COLUMNS.join(', ')}) VALUES ${places.join(', ')}`,
        rows.flatMap(r => [r.id, r.conversationId, r.encryptedBlob, r.iv, r.cacheVersion, r.encryptionVersion, r.undecryptable ? 1 : 0, r.deletedAt, r.createdAt, r.cachedAt]),
      );
    }
  }

  async has(id: string): Promise<boolean> {
    return (await this.db!.select<Row[]>('SELECT id FROM message_cache WHERE id = $1', [id])).length > 0;
  }

  async get(id: string): Promise<EncryptedCacheRecord | null> {
    return (await this.records('WHERE id = $1', [id]))[0] ?? null;
  }

  async queryByConversation(conversationId: string, limit: number): Promise<EncryptedCacheRecord[]> {
    return (await this.records('WHERE conversation_id = $1 ORDER BY created_at DESC LIMIT $2', [conversationId, limit])).reverse();
  }

  async queryByConversationPaged(conversationId: string, afterCreatedAt: number, limit: number): Promise<EncryptedCacheRecord[]> {
    return this.records('WHERE conversation_id = $1 AND created_at > $2 ORDER BY created_at ASC LIMIT $3', [conversationId, afterCreatedAt, limit]);
  }

  async queryAllIds(conversationId: string): Promise<string[]> {
    return (await this.db!.select<Row[]>('SELECT id FROM message_cache WHERE conversation_id = $1', [conversationId])).map(row => row['id'] as string);
  }

  async queryNewestId(conversationId: string): Promise<string | null> {
    const rows = await this.db!.select<Row[]>('SELECT id FROM message_cache WHERE conversation_id = $1 ORDER BY created_at DESC LIMIT 1', [conversationId]);
    return (rows[0]?.['id'] as string | undefined) ?? null;
  }

  async updateDeletedAt(id: string, deletedAt: number): Promise<void> {
    await this.db!.execute('UPDATE message_cache SET deleted_at = $1 WHERE id = $2', [deletedAt, id]);
  }

  async delete(id: string): Promise<void> {
    await this.db!.execute('DELETE FROM message_cache WHERE id = $1', [id]);
  }

  async clear(): Promise<void> {
    await this.db!.execute('DELETE FROM message_cache');
  }

  async clearConversation(conversationId: string, upTo = Number.MAX_SAFE_INTEGER): Promise<number> {
    return (await this.db!.execute('DELETE FROM message_cache WHERE conversation_id = $1 AND created_at <= $2', [conversationId, upTo])).rowsAffected;
  }

  async close(): Promise<void> {
    const db = this.db;
    this.db = null;
    await db?.close(db.path);
  }

  private async records(where: string, values: unknown[]): Promise<EncryptedCacheRecord[]> {
    return (await this.db!.select<Row[]>(`SELECT * FROM message_cache ${where}`, values)).map(row => ({
      id:                row['id'] as string,
      conversationId:    row['conversation_id'] as string,
      encryptedBlob:     row['encrypted_blob'] as string,
      iv:                row['iv'] as string,
      cacheVersion:      row['cache_version'] as number,
      encryptionVersion: row['encryption_version'] as number,
      undecryptable:     row['undecryptable'] === 1,
      deletedAt:         row['deleted_at'] as number | null,
      createdAt:         row['created_at'] as number,
      cachedAt:          row['cached_at'] as number,
    }));
  }
}
