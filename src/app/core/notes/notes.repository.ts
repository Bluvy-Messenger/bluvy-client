import { Injectable, inject } from '@angular/core';
import { ApiClientService } from '../infrastructure/api-client.service';
import type { BluvyNoteRecord, EncryptedNoteEnvelope } from './notes.types';

export interface PdsNoteRecordItem {
  id:    string;
  cid:   string;
  value: BluvyNoteRecord;
}

/** Encrypted notes on the account's own PDS, through the server. */
@Injectable({ providedIn: 'root' })
export class NotesRepository {
  private api = inject(ApiClientService);

  /** @param cid the version being replaced, none for a new note */
  async putRecord(id: string, envelope: EncryptedNoteEnvelope, cid?: string): Promise<{ cid: string }> {
    const { ciphertext, nonce, keyGeneration, createdAt, updatedAt } = envelope;
    return this.api.put(`/v1/notes/${encodeURIComponent(id)}`, { ciphertext, nonce, keyGeneration, createdAt, updatedAt, cid });
  }

  async deleteRecord(id: string): Promise<void> {
    await this.api.delete(`/v1/notes/${encodeURIComponent(id)}`);
  }

  async listRecords(cursor?: string): Promise<{ data: PdsNoteRecordItem[]; cursor: string | null }> {
    return this.api.get('/v1/notes', cursor ? { params: { cursor } } : undefined);
  }
}
