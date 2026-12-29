import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../auth/auth.service';
import { AccountIdentityService } from '../identity/account-identity.service';
import { MlsCoordinatorBase } from '../mls/coordinator/mls-coordinator.base';
import { PeerMessageRecoveryService } from '../mls/recovery/peer-message-recovery.service';
import { SyncService } from '../sync/sync.service';
import { ConversationsService } from './conversations.service';
import { MessageCacheService } from './message-cache.service';
import { OutboxRepository } from './outbox.repository';
import type { CachedMessage, ConversationListItem, MessageItem } from './conversation.types';

/** A message as the user wrote it. Its id never changes: the server keeps only one, however often it is sent. */
export interface OutgoingMessage {
  id:        string;
  plaintext: string;
  createdAt: number;
}

/** The only place where messages are encrypted to be sent, and decrypted when they come. */
@Injectable({ providedIn: 'root' })
export class MessageExchangeService {
  private readonly authSvc     = inject(AuthService);
  private readonly identitySvc = inject(AccountIdentityService);
  private readonly coordinator = inject(MlsCoordinatorBase);
  private readonly recovery    = inject(PeerMessageRecoveryService);
  private readonly syncSvc     = inject(SyncService);
  private readonly convSvc     = inject(ConversationsService);
  private readonly cache       = inject(MessageCacheService);
  private readonly outbox      = inject(OutboxRepository);

  /** Joins or creates the encrypted group. */
  async ready(conversation: ConversationListItem, signal?: AbortSignal): Promise<void> {
    const { user, device } = this.account();
    const { id, type, participant } = conversation;
    const isGroup = type === 'group';
    const members = isGroup ? didsOf(conversation) : [user.did, participant.did];
    await this.identitySvc.checkPeer(id, isGroup ? 'group' : participant.did);
    // The two people shown on screen, and nobody the server would add.
    if (!isGroup) await this.identitySvc.require().approveMembers(id, members);
    await this.coordinator.ensureGroupReady(id, participant.did, user, device, signal, undefined, members);
    // Not caught: someone who left could still read what is sent.
    if (isGroup) await this.followMembers(conversation);
  }

  /** Puts in the encrypted group the members the server knows, and takes out those who left. */
  async followMembers({ id, ...conversation }: ConversationListItem): Promise<void> {
    const { user, device } = this.account();
    const latest = async () => didsOf(await firstValueFrom(this.convSvc.getConversationById(id)));
    await this.coordinator.syncMembers(id, didsOf(conversation), latest, user, device);
  }

  /** Erases the messages kept here until then. @returns whether there were any */
  async forget(conversationId: string, upTo: number): Promise<boolean> {
    const { user, device } = this.account();
    await this.cache.initialize(user.did, device.id);
    return this.alone(conversationId, async () => await this.cache.forget(conversationId, upTo) > 0);
  }

  /** Again with the same message after a failure. Kept in the outbox until the server has it. */
  async send(conversation: ConversationListItem, message: OutgoingMessage, signal?: AbortSignal): Promise<CachedMessage> {
    const { user, device } = this.account();
    const { id, plaintext, createdAt } = message;
    const conversationId = conversation.id;
    await this.outbox.initialize(user.did, device.id);
    await this.outbox.add({ localId: id, conversationId, plaintext, createdAt });
    await this.ready(conversation, signal);

    const sent = await this.alone(conversationId, async () => {
      const known = await this.cache.getById(id);
      if (known && isReadable(known)) return known; // the server had it after all
      const ciphertext = await this.coordinator.encryptMessage(conversationId, plaintext, user, device, { messageId: id, authorDid: user.did });
      const accepted = await firstValueFrom(this.convSvc.sendMessage(conversationId, id, ciphertext));
      return this.keep({ id, conversationId, senderDid: user.did, senderDeviceId: device.id, createdAt: accepted.createdAt }, plaintext);
    });
    await this.outbox.remove(id);
    return sent;
  }

  /** Decrypts a message once, whoever asks. Null when it has to wait for the group, or is refused. */
  async receive(message: MessageItem): Promise<CachedMessage | null> {
    const { user, device } = this.account();
    const { id, conversationId, senderDid, senderDeviceId, createdAt, ciphertext } = message;
    await this.cache.initialize(user.did, device.id);
    return this.alone(conversationId, async () => {
      const known = await this.cache.getById(id);
      if (known && known.conversationId !== conversationId) {
        console.warn('[MessageExchange] message refused, it belongs to another conversation:', id);
        return null;
      }
      if (known && (isReadable(known) || known.deletedAt !== null)) return known;

      const isMine = senderDid === user.did;
      if (isMine && senderDeviceId === device.id) {
        // Sent from here, but the answer was lost: MLS cannot decrypt what this device encrypted.
        await this.outbox.initialize(user.did, device.id);
        const written = (await this.outbox.getByConversation(conversationId)).find(({ localId }) => localId === id);
        if (written) {
          const sent = await this.keep(message, written.plaintext);
          await this.outbox.remove(id);
          return sent;
        }
      }

      const result = await this.coordinator.decryptMessage(conversationId, id, senderDid, senderDeviceId, isMine, createdAt, ciphertext, user, device);
      if (result.state === 'pending_decrypt') return null;
      if (result.state === 'plaintext') return this.keep(message, result.plaintext, result.authorSignature);
      // This account's own: a placeholder rather than an unreadable message.
      const unread = this.toCached(message, '', !isMine);
      await this.cache.store(unread);
      if (!isMine) this.recovery.requestResend(conversationId, id);
      return unread;
    });
  }

  /** Tries again what could not be read. Not while messages are erased: one would be kept again. */
  async retryUnreadable(conversationId: string): Promise<void> {
    const { user, device } = this.account();
    await this.alone(conversationId, () => this.coordinator.retryUndecryptableFromCache(conversationId, user, device));
  }

  private async keep(message: Omit<MessageItem, 'ciphertext'>, plaintext: string, authorSignature?: string): Promise<CachedMessage> {
    const cached = { ...this.toCached(message, plaintext, false), authorSignature };
    await this.cache.store(cached);
    const { id: messageId, conversationId, createdAt, senderDid } = message;
    this.syncSvc.enqueue({ messageId, conversationId, plaintext, createdAt, senderDid, authorSignature });
    return cached;
  }

  private toCached({ id, conversationId, senderDid, senderDeviceId, createdAt }: Omit<MessageItem, 'ciphertext'>, plaintext: string, undecryptable: boolean): CachedMessage {
    return {
      id, conversationId, senderDid, senderDeviceId, createdAt, plaintext, undecryptable,
      isMine:            senderDid === this.account().user.did,
      cacheVersion:      1,
      encryptionVersion: 1,
      deletedAt:         null,
      cachedAt:          Date.now(),
    };
  }

  // Two decryptions of one message would lose it. Across tabs too.
  private alone<T>(conversationId: string, action: () => Promise<T>): Promise<T> {
    return navigator.locks.request(`bluvy-messages:${this.account().user.did}:${conversationId}`, action) as Promise<T>;
  }

  private account() {
    const user = this.authSvc.currentUser(), device = this.authSvc.currentDevice();
    if (!user || !device) throw new Error('Not authenticated');
    return { user, device };
  }
}

function didsOf({ members }: Pick<ConversationListItem, 'members'>): string[] {
  return (members ?? []).map(({ did }) => did);
}

function isReadable({ undecryptable, isMine, plaintext }: CachedMessage): boolean {
  return !undecryptable && !(isMine && plaintext === '');
}
