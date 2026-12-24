import { Injectable, inject } from '@angular/core';
import { Observable, from } from 'rxjs';
import { map } from 'rxjs/operators';
import type {
  ConversationListItem,
  ConversationResult,
  ConversationsPage,
  MessageItem,
  MessagesPage,
  RecreateConversationResult,
} from './conversation.types';
import {
  mapConversationListItem,
  mapConversationResult,
  mapConversationsPage,
  mapMessageItem,
  mapMessagesPage,
} from './conversation.mapper';
import { ApiClientService } from '../infrastructure/api-client.service';

@Injectable({ providedIn: 'root' })
export class ConversationRepository {
  private apiClient = inject(ApiClientService);

  getConversations(cursor?: string, limit = 20, archived?: boolean): Observable<ConversationsPage> {
    const params: Record<string, string> = { limit: String(limit) };
    if (cursor) params['cursor'] = cursor;
    if (archived !== undefined) params['archived'] = String(archived);
    return from(this.apiClient.get<ConversationsPage>('/v1/conversations', { params })).pipe(
      map(mapConversationsPage),
    );
  }

  getConversationById(id: string): Observable<ConversationListItem> {
    return from(this.apiClient.get<ConversationListItem>(`/v1/conversations/${id}`)).pipe(
      map(mapConversationListItem),
    );
  }

  createOrGetDm(participantDid: string): Observable<ConversationListItem> {
    return from(this.apiClient.post<ConversationListItem>('/v1/conversations', { participantDid })).pipe(
      map(mapConversationListItem),
    );
  }

  getMessages(conversationId: string, before?: string, limit = 50): Observable<MessagesPage> {
    const params: Record<string, string> = { limit: String(limit) };
    if (before) params['before'] = before;
    return from(this.apiClient.get<MessagesPage>(
      `/v1/conversations/${encodeURIComponent(conversationId)}/messages`,
      { params },
    )).pipe(
      map(mapMessagesPage),
    );
  }

  // Fetches one message (with its current server-side ciphertext). Used by the
  // undecryptable-message sweep to re-attempt MLS decryption of a message
  // whose pending_decrypt queue entry was already consumed.
  getMessageById(conversationId: string, messageId: string): Observable<MessageItem> {
    return from(this.apiClient.get<{ data: MessageItem }>(
      `/v1/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}`,
    )).pipe(
      map(res => mapMessageItem(res.data)),
    );
  }

  /** @param id chosen here: sending the same message twice keeps only one */
  sendMessage(conversationId: string, id: string, ciphertext: string): Observable<MessageItem> {
    return from(this.apiClient.post<MessageItem>(
      `/v1/conversations/${encodeURIComponent(conversationId)}/messages`,
      { id, ciphertext },
    )).pipe(
      map(mapMessageItem),
    );
  }

  /** @returns by conversation id, until when the messages were deleted: those it was recreated from too */
  deleteConversation(id: string): Observable<{ cleared: Record<string, number> }> {
    return from(this.apiClient.delete<{ cleared: Record<string, number> }>(`/v1/conversations/${encodeURIComponent(id)}`));
  }

  getCleared(): Observable<{ cleared: Record<string, number> }> {
    return from(this.apiClient.get<{ cleared: Record<string, number> }>('/v1/conversations/cleared'));
  }

  muteConversation(id: string, muted: boolean): Observable<void> {
    return from(this.apiClient.post<void>(`/v1/conversations/${encodeURIComponent(id)}/mute`, { muted }));
  }

  /** Only someone this account has a conversation with. */
  blockContact(did: string, blocked: boolean): Observable<void> {
    const path = `/v1/blocks/${encodeURIComponent(did)}`;
    return from(blocked ? this.apiClient.put<void>(path, {}) : this.apiClient.delete<void>(path));
  }

  addMember(id: string, did: string): Observable<ConversationListItem> {
    return from(this.apiClient.post<ConversationListItem>(`/v1/conversations/${encodeURIComponent(id)}/members`, { memberDids: [did] })).pipe(
      map(mapConversationListItem),
    );
  }

  removeMember(id: string, did: string): Observable<void> {
    return from(this.apiClient.delete<void>(`/v1/conversations/${encodeURIComponent(id)}/members/${encodeURIComponent(did)}`));
  }

  archiveConversation(id: string, archived: boolean): Observable<void> {
    return from(this.apiClient.post<void>(`/v1/conversations/${encodeURIComponent(id)}/archive`, { archived }));
  }

  // Root Cause #3 fallback (see AUDIT_02/04/05, Phase 9): explicit, user-visible
  // recreate when the automatic re-provisioning path (claimInitiatorSlot Option A)
  // cannot heal a conversation on its own. Idempotent server-side.
  recreateConversation(id: string): Observable<RecreateConversationResult> {
    return from(this.apiClient.post<RecreateConversationResult>(`/v1/conversations/${encodeURIComponent(id)}/recreate`, {}));
  }

  createGroupConversation(participantDids: string[], name?: string): Observable<ConversationListItem> {
    return from(this.apiClient.post<ConversationListItem>('/v1/conversations/group', { participantDids, name })).pipe(
      map(mapConversationListItem),
    );
  }

  updateGroupName(id: string, name: string): Observable<ConversationListItem> {
    return from(this.apiClient.patch<ConversationListItem>(`/v1/conversations/${encodeURIComponent(id)}/name`, { name })).pipe(
      map(mapConversationListItem),
    );
  }

  fetchServerConfig(): Observable<{ maxGroupMembers: number }> {
    return from(this.apiClient.get<{ maxGroupMembers: number }>('/v1/conversations/config'));
  }
}
