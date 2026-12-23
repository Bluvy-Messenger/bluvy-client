import { Injectable, inject } from '@angular/core';
import { Observable, Subject } from 'rxjs';
import { concatMap, tap } from 'rxjs/operators';
import { AccountIdentityService } from '../identity/account-identity.service';
import { ConversationRepository } from './conversation.repository';
import type {
  ConversationResult,
  ConversationParticipant,
  ConversationListItem,
  ConversationsPage,
  MessageItem,
  MessagesPage,
  RecreateConversationResult,
} from './conversation.types';

export type {
  ConversationResult,
  ConversationParticipant,
  ConversationListItem,
  ConversationsPage,
  MessageItem,
  MessagesPage,
  RecreateConversationResult,
} from './conversation.types';

@Injectable({ providedIn: 'root' })
export class ConversationsService {
  private repo = inject(ConversationRepository);
  private identitySvc = inject(AccountIdentityService);

  private conversationDeletedSubject = new Subject<string>();
  conversationDeleted$ = this.conversationDeletedSubject.asObservable();

  private conversationArchivedSubject = new Subject<{ id: string; archived: boolean }>();
  conversationArchived$ = this.conversationArchivedSubject.asObservable();

  getConversations(cursor?: string, limit = 20, archived?: boolean): Observable<ConversationsPage> {
    return this.repo.getConversations(cursor, limit, archived);
  }

  getConversationById(id: string): Observable<ConversationListItem> {
    return this.repo.getConversationById(id);
  }

  createOrGetDm(participantDid: string): Observable<ConversationListItem> {
    return this.repo.createOrGetDm(participantDid).pipe(concatMap(async conversation => {
      if (conversation.type !== 'dm' || conversation.participant.did !== participantDid) throw new Error('Not the conversation asked for');
      await this.identitySvc.checkPeer(conversation.id, participantDid);
      return conversation;
    }));
  }

  getMessages(conversationId: string, before?: string, limit = 50): Observable<MessagesPage> {
    return this.repo.getMessages(conversationId, before, limit);
  }

  getMessageById(conversationId: string, messageId: string): Observable<MessageItem> {
    return this.repo.getMessageById(conversationId, messageId);
  }

  sendMessage(conversationId: string, id: string, ciphertext: string): Observable<MessageItem> {
    return this.repo.sendMessage(conversationId, id, ciphertext);
  }

  deleteConversation(id: string): Observable<void> {
    return this.repo.deleteConversation(id).pipe(
      tap(() => this.conversationDeletedSubject.next(id))
    );
  }

  archiveConversation(id: string, archived: boolean): Observable<void> {
    return this.repo.archiveConversation(id, archived).pipe(
      tap(() => this.conversationArchivedSubject.next({ id, archived }))
    );
  }

  recreateConversation(id: string): Observable<RecreateConversationResult> {
    return this.repo.recreateConversation(id);
  }

  createGroupConversation(participantDids: string[], name?: string): Observable<ConversationListItem> {
    return this.repo.createGroupConversation(participantDids, name).pipe(concatMap(async conversation => {
      // The user's choice, and nobody the server would add.
      const identity = this.identitySvc.require();
      await identity.approveMembers(conversation.id, [identity.did, ...participantDids]);
      return conversation;
    }));
  }

  updateGroupName(id: string, name: string): Observable<ConversationListItem> {
    return this.repo.updateGroupName(id, name);
  }

  fetchServerConfig(): Observable<{ maxGroupMembers: number }> {
    return this.repo.fetchServerConfig();
  }
}
