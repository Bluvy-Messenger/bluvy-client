import { Injectable, inject } from '@angular/core';
import { Subject, firstValueFrom } from 'rxjs';
import { AuthService } from '../auth/auth.service';
import { AccountIdentityService } from '../identity/account-identity.service';
import { SocketService } from '../infrastructure/socket.service';
import { MlsCoordinatorBase } from '../mls/coordinator/mls-coordinator.base';
import { ConversationRepository } from './conversation.repository';
import { MessageExchangeService } from './message-exchange.service';
import { OutboxRepository } from './outbox.repository';
import type { ConversationListItem } from './conversation.types';

/** Who is in a conversation, and what this account deleted or left, here or on another device. */
@Injectable({ providedIn: 'root' })
export class ConversationChangesService {
  private readonly repo        = inject(ConversationRepository);
  private readonly exchange    = inject(MessageExchangeService);
  private readonly outbox      = inject(OutboxRepository);
  private readonly authSvc     = inject(AuthService);
  private readonly identitySvc = inject(AccountIdentityService);
  private readonly coordinator = inject(MlsCoordinatorBase);
  private readonly socketSvc   = inject(SocketService);

  private readonly _removed = new Subject<string>();
  private readonly _cleared = new Subject<string>();
  /** By id, a conversation to stop showing. */
  readonly removed$ = this._removed.asObservable();
  /** By id, a conversation that lost messages kept on this device. */
  readonly cleared$ = this._cleared.asObservable();

  /** To call once, when the app starts. */
  start(): void {
    const report = (err: unknown) => console.error('[ConversationChanges] failed:', err);
    this.socketSvc.conversationLeft$.subscribe(({ conversationId }) => void this.left(conversationId).catch(report));
    this.socketSvc.conversationCleared$.subscribe(({ cleared }) => void this.remove(cleared).catch(report));
    // What was deleted elsewhere while this device was away.
    this.socketSvc.connect$.subscribe(() => void firstValueFrom(this.repo.getCleared()).then(({ cleared }) => this.forget(cleared)).catch(report));
  }

  /** For this account only, on all its devices and in its backup. */
  async delete(id: string): Promise<void> {
    const { cleared } = await firstValueFrom(this.repo.deleteConversation(id));
    await this.forgetUnsent(id);
    await this.remove(cleared);
  }

  /** They read what follows, once each member's device has accepted them. */
  async addMember(conversation: ConversationListItem, did: string): Promise<ConversationListItem> {
    // Someone coming back may still be in the encrypted group, with keys their device no longer has.
    await this.exchange.followMembers(conversation);
    const updated = await firstValueFrom(this.repo.addMember(conversation.id, did));
    await this.identitySvc.require().approveMembers(conversation.id, [did]);
    await this.followLater(updated);
    return updated;
  }

  async removeMember(conversation: ConversationListItem, did: string): Promise<ConversationListItem> {
    await firstValueFrom(this.repo.removeMember(conversation.id, did));
    const updated = { ...conversation, members: (conversation.members ?? []).filter(member => member.did !== did) };
    await this.followLater(updated);
    return updated;
  }

  async leave(id: string): Promise<void> {
    await firstValueFrom(this.repo.removeMember(id, this.account().user.did));
    await this.forgetUnsent(id);
    await this.left(id);
    await this.remove({ [id]: Date.now() });
  }

  // Tried again before the next message, which is not sent without it.
  private followLater(conversation: ConversationListItem): Promise<void> {
    return this.exchange.followMembers(conversation).catch(err => console.warn('[ConversationChanges] members not followed yet:', err));
  }

  private async left(id: string): Promise<void> {
    this._removed.next(id);
    const { user, device } = this.account();
    await this.coordinator.forgetGroup(id, user, device);
  }

  private async remove(cleared: Record<string, number>): Promise<void> {
    for (const id of Object.keys(cleared)) this._removed.next(id);
    await this.forget(cleared);
  }

  private async forget(cleared: Record<string, number>): Promise<void> {
    for (const [id, upTo] of Object.entries(cleared)) {
      if (await this.exchange.forget(id, upTo)) this._cleared.next(id);
    }
  }

  private async forgetUnsent(id: string): Promise<void> {
    const { user, device } = this.account();
    await this.outbox.initialize(user.did, device.id);
    for (const { localId } of await this.outbox.getByConversation(id)) await this.outbox.remove(localId);
  }

  private account() {
    const user = this.authSvc.currentUser(), device = this.authSvc.currentDevice();
    if (!user || !device) throw new Error('Not authenticated');
    return { user, device };
  }
}
