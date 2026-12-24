import { Injectable, inject, signal, computed } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { NotesRepository, type PdsNoteRecordItem } from './notes.repository';
import { NotesLocalStoreService } from './notes-local-store.service';
import {
  derivePersonalNotesKey,
  encryptNotePayload,
  decryptNotePayload,
} from './notes.crypto';
import {
  type NoteItem,
  type NotePlaintext,
} from './notes.types';
import { SecureLocalStorageService } from '../secure-local-storage/secure-local-storage.service';

function generateRkey(): string {
  const timestamp = Date.now().toString(36);
  const random = Math.random().toString(36).substring(2, 8);
  return `${timestamp}${random}`;
}

@Injectable({ providedIn: 'root' })
export class NotesService {
  private repository   = inject(NotesRepository);
  private localStore   = inject(NotesLocalStoreService);
  private secureStorage = inject(SecureLocalStorageService);

  private currentDid: string | null = null;
  /** One thing at a time with the server: a note sent twice at once would conflict with itself. */
  private work: Promise<unknown> = Promise.resolve();
  /** With those whose deletion the server has not received. */
  private readonly items = signal<NoteItem[]>([]);

  // ── Reactive Signals ──────────────────────────────────────────────────────────

  readonly notes      = computed(() => this.items().filter(({ syncStatus }) => syncStatus !== 'pending_delete'));
  readonly loading    = signal<boolean>(false);
  readonly syncing    = signal<boolean>(false);
  readonly error      = signal<string | null>(null);

  readonly totalCount = computed(() => this.notes().length);

  /**
   * The most recent note item in the conversation thread.
   */
  readonly latestNote = computed(() => {
    const list = this.notes();
    return list.length > 0 ? list[list.length - 1]! : null;
  });

  // ── Lifecycle ────────────────────────────────────────────────────────────────

  async initialize(userDid: string): Promise<void> {
    if (this.currentDid === userDid && this.items().length > 0) {
      void this.syncWithPds();
      return;
    }

    this.currentDid = userDid;
    this.loading.set(true);
    this.error.set(null);

    try {
      await this.localStore.initialize(userDid);
      const cached = await this.localStore.getAllNotes();
      if (this.currentDid !== userDid) return;
      this.items.set(cached);

      // Background PDS synchronization
      void this.syncWithPds();
    } catch (err) {
      console.error('[NotesService] Initialization error:', err);
      this.error.set('Impossible de charger les notes.');
    } finally {
      this.loading.set(false);
    }
  }

  reset(): void {
    this.currentDid = null;
    this.items.set([]);
    this.loading.set(false);
    this.syncing.set(false);
    this.error.set(null);
    this.localStore.close();
  }

  // ── Key Management ───────────────────────────────────────────────────────────

  /** Read each time: the backup key may have been replaced since. */
  private async currentKey(): Promise<{ key: CryptoKey; generation: number }> {
    if (!this.currentDid) throw new Error('Not authenticated');
    const stored = await this.secureStorage.loadMbk(this.currentDid);
    if (!stored) throw new Error('The passphrase is needed first');
    const key = await derivePersonalNotesKey(stored.bytes.slice(0, 32)); // the account's own key follows
    stored.bytes.fill(0);
    return { key, generation: stored.keyGeneration };
  }

  // ── CRUD Operations ──────────────────────────────────────────────────────────

  /** Shown and kept here at once, then sent. */
  async sendNote(text: string, tags: string[] = [], pinned = false): Promise<NoteItem> {
    const trimmed = text.trim();
    if (!trimmed) throw new Error('Note text cannot be empty');

    const { generation } = await this.currentKey();
    const now = Date.now();
    return this.change({
      id: generateRkey(),
      text: trimmed,
      tags,
      pinned,
      keyGeneration: generation,
      createdAt: now,
      updatedAt: now,
      syncStatus: 'pending_upload',
    });
  }

  async editNote(id: string, text: string, tags?: string[], pinned?: boolean): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed) throw new Error('Note text cannot be empty');

    const existing = this.notes().find(n => n.id === id);
    if (!existing) throw new Error('Note not found');
    await this.change({
      ...existing,
      text: trimmed,
      tags: tags ?? existing.tags,
      pinned: pinned ?? existing.pinned,
      updatedAt: Math.max(Date.now(), existing.updatedAt + 1),
      syncStatus: 'pending_upload',
    });
  }

  /** Hidden at once, and forgotten here once the server has deleted it. */
  async deleteNote(id: string): Promise<void> {
    const note = this.items().find(n => n.id === id);
    if (note) await this.change({ ...note, syncStatus: 'pending_delete' });
  }

  async togglePin(id: string): Promise<void> {
    const note = this.notes().find(n => n.id === id);
    if (note) await this.editNote(id, note.text, note.tags, !note.pinned);
  }

  private async change(note: NoteItem): Promise<NoteItem> {
    const did = this.currentDid;
    await this.keep(note);
    void this.inTurn(() => this.send(did, note.id));
    return note;
  }

  private async keep(note: NoteItem): Promise<void> {
    this.items.update(list => [...list.filter(({ id }) => id !== note.id), note].sort((a, b) => a.createdAt - b.createdAt));
    await this.localStore.saveNote(note);
  }

  private async forget(id: string): Promise<void> {
    this.items.update(list => list.filter(n => n.id !== id));
    await this.localStore.deleteNote(id);
  }

  // ── PDS Synchronization ──────────────────────────────────────────────────────

  private inTurn<T>(action: () => Promise<T>): Promise<T> {
    const result = this.work.then(action);
    this.work = result.catch(() => undefined);
    return result;
  }

  /** @returns false when the server cannot be reached: no use in trying the next ones */
  private async send(did: string | null, id: string): Promise<boolean> {
    const note = this.items().find(n => n.id === id);
    if (!did || did !== this.currentDid || !note || note.syncStatus === 'synced') return true;
    try {
      if (note.syncStatus === 'pending_delete') {
        await this.repository.deleteRecord(id);
        if (did === this.currentDid) await this.forget(id);
        return true;
      }
      const { key, generation } = await this.currentKey();
      const { text, tags, pinned, color } = note;
      const envelope = await encryptNotePayload(key, { text, tags, pinned, color }, generation, new Date(note.createdAt).toISOString(), new Date(note.updatedAt).toISOString());
      if (did !== this.currentDid) return true;
      const { cid } = await this.repository.putRecord(id, envelope, note.cid);
      if (did !== this.currentDid) return true;
      const latest = this.items().find(n => n.id === id);
      // Changed again meanwhile: its own turn comes next, over this version.
      if (latest) await this.keep(latest === note ? { ...note, cid, keyGeneration: generation, syncStatus: 'synced', error: undefined } : { ...latest, cid });
      return true;
    } catch (err) {
      console.warn('[NotesService] note not sent, tried again at the next synchronization:', err);
      const latest = this.items().find(n => n.id === id);
      if (did === this.currentDid && latest?.syncStatus === 'pending_upload') await this.keep({ ...latest, syncStatus: 'error' });
      return err instanceof HttpErrorResponse && err.status === 409; // changed elsewhere: the next synchronization settles it
    }
  }

  /**
   * Brings the notes of the other devices, and sends what could not be sent.
   * @returns whether everything is in step
   */
  async syncWithPds(): Promise<boolean> {
    const did = this.currentDid;
    if (!did) return false;
    this.syncing.set(true);
    try {
      return await this.inTurn(async () => {
        const { key } = await this.currentKey();
        const records: PdsNoteRecordItem[] = [];
        let cursor: string | undefined;
        do {
          const page = await this.repository.listRecords(cursor);
          records.push(...page.data);
          cursor = page.data.length ? page.cursor ?? undefined : undefined;
        } while (cursor);
        const received = await Promise.all(records.map(async record => ({
          record,
          // Null: encrypted with an earlier key, or damaged.
          plain: await decryptNotePayload(key, record.value).catch(() => null),
        })));
        if (did !== this.currentDid) return false;

        for (const { record, plain } of received) {
          const local = this.items().find(({ id }) => id === record.id);
          const next = reconcile(local, record, plain);
          if (next && next !== local) await this.keep(next);
        }
        const onServer = new Set(records.map(({ id }) => id));
        for (const note of this.items().filter(({ id }) => !onServer.has(id))) {
          // Deleted on another device.
          if (note.syncStatus === 'synced' || note.syncStatus === 'pending_delete') await this.forget(note.id);
          else await this.keep({ ...note, cid: undefined, syncStatus: 'pending_upload' });
        }

        for (const { id } of this.items().filter(({ syncStatus }) => syncStatus !== 'synced')) {
          if (!await this.send(did, id)) break;
        }
        return this.items().every(({ syncStatus }) => syncStatus === 'synced');
      });
    } catch (err) {
      console.warn('[NotesService] notes not synchronized:', err);
      return false;
    } finally {
      this.syncing.set(false);
    }
  }
}

/** What to keep of a note the server has. Undefined: unreadable, and unknown here. */
function reconcile(local: NoteItem | undefined, { id, cid, value }: PdsNoteRecordItem, plain: NotePlaintext | null): NoteItem | undefined {
  if (local?.syncStatus === 'pending_delete') return local;
  const createdAt = Date.parse(value.createdAt) || Date.now();
  const updatedAt = Date.parse(value.updatedAt) || createdAt;
  const isUnsent  = local !== undefined && local.syncStatus !== 'synced';

  if (local && isUnsent && local.updatedAt >= updatedAt) return { ...local, cid, syncStatus: 'pending_upload' };
  if (plain) {
    if (local?.cid === cid && !isUnsent) return local;
    const { text, tags = [], pinned = false, color } = plain;
    return { id, cid, text, tags, pinned, color, keyGeneration: value.keyGeneration, createdAt, updatedAt, syncStatus: 'synced' };
  }
  // Only the key was replaced: the copy here is the same text, sent again with the new key.
  if (local && local.cid === cid) return { ...local, syncStatus: 'pending_upload' };
  return local;
}
