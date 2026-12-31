import {
  Component, OnDestroy, ViewChild, ChangeDetectorRef, inject, effect,
} from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { AsyncPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom, fromEvent, Observable, Subscription } from 'rxjs';
import { map } from 'rxjs/operators';
import {
  IonHeader, IonToolbar, IonTitle, IonContent,
  IonFooter,
  IonText,
  IonButtons, IonBackButton, IonButton,
  IonPopover, IonIcon,
  ToastController,
} from '@ionic/angular/standalone';
import { AvatarComponent } from '../../components/ui/avatar/avatar.component';
import { GroupMembersModalComponent } from '../../components/chat/group-members-modal/group-members-modal.component';
import { MessageBubbleComponent } from '../../components/chat/message-bubble/message-bubble.component';
import { MessageComposerComponent } from '../../components/chat/message-composer/message-composer.component';
import { TypingIndicatorComponent } from '../../components/chat/typing-indicator/typing-indicator.component';
import { BreakpointService } from '../../core/layout/breakpoint.service';
import { PresenceService } from '../../core/presence/presence.service';
import { AuthService } from '../../core/auth/auth.service';
import { ConversationsService } from '../../core/conversation/conversations.service';
import { ConversationChangesService } from '../../core/conversation/conversation-changes.service';
import { ContactsService } from '../../core/contact/contacts.service';
import type { ConversationListItem, ConversationParticipant } from '../../core/conversation/conversation.types';
import { MlsCoordinatorBase } from '../../core/mls/coordinator/mls-coordinator.base';
import { SocketService } from '../../core/infrastructure/socket.service';
import { ConnectivityService } from '../../core/infrastructure/connectivity.service';
import type { MessageNewPayload, WelcomeNewPayload } from '../../core/infrastructure/socket.types';
import { MessageCacheService } from '../../core/conversation/message-cache.service';
import { MessageExchangeService, type OutgoingMessage } from '../../core/conversation/message-exchange.service';
import { OutboxRepository } from '../../core/conversation/outbox.repository';
import { AccountIdentityService } from '../../core/identity/account-identity.service';
import type { CachedMessage, DisplayMessage, MessageItem, MessageReplyTo } from '../../core/conversation/conversation.types';
import type { PlaceData } from '../../core/place/place.types';
import { MessagePayloadHelper } from '../../core/conversation/message-payload.helper';
import { SyncService } from '../../core/sync/sync.service';
import { TypingService } from '../../core/typing/typing.service';
import { ReceiptsService } from '../../core/receipts/receipts.service';
import { AppLockService } from '../../core/app-lock/app-lock.service';
import { EmbedSessionOverrideService } from '../../core/embed/embed-session-override.service';
import { environment } from '../../../environments/environment';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';


import { PeerMessageRecoveryService } from '../../core/mls/recovery/peer-message-recovery.service';
import { ROUTES } from '../../core/routes';

const PAGE = 50;

function newMessage(plaintext: string): OutgoingMessage {
  return { id: crypto.randomUUID(), plaintext, createdAt: Date.now() };
}

/** A failure on the way. Not a refusal, by the server or because a contact's key or the members changed. */
function isNetworkFailure(err: unknown): boolean {
  return err instanceof HttpErrorResponse && (err.status === 0 || err.status >= 500);
}

/** One of these people blocked the other. */
function isBlockedError(err: unknown): boolean {
  return err instanceof HttpErrorResponse && err.error?.error?.code === 'BLOCKED';
}

@Component({
  selector:    'app-conversation',
  templateUrl: './conversation.page.html',
  styleUrls:   ['./conversation.page.scss'],
  standalone:  true,
  imports: [
    AsyncPipe,
    IonHeader, IonToolbar, IonTitle, IonContent,
    IonFooter,
    IonText,
    IonButtons, IonBackButton, IonButton,
    IonPopover, IonIcon,
    AvatarComponent,
    GroupMembersModalComponent,
    MessageBubbleComponent, MessageComposerComponent, TypingIndicatorComponent,
    TranslatePipe,
  ],
})
export class ConversationPage implements OnDestroy {
  @ViewChild(IonContent) private ionContent!: IonContent;
  @ViewChild('optionsPopover') optionsPopover!: IonPopover;

  protected readonly environment = environment;

  private route           = inject(ActivatedRoute);
  private router          = inject(Router);
  private authSvc         = inject(AuthService);
  private convSvc         = inject(ConversationsService);
  private changesSvc      = inject(ConversationChangesService);
  private contactsSvc     = inject(ContactsService);
  private coordinator     = inject(MlsCoordinatorBase);
  private socketSvc       = inject(SocketService);
  private connectivitySvc = inject(ConnectivityService);
  private cdr             = inject(ChangeDetectorRef);
  private messageCacheSvc = inject(MessageCacheService);
  private outboxRepo      = inject(OutboxRepository);
  private exchange        = inject(MessageExchangeService);
  private identitySvc     = inject(AccountIdentityService);
  private syncSvc         = inject(SyncService);
  private typingSvc       = inject(TypingService);
  private receiptsSvc     = inject(ReceiptsService);
  private lockSvc         = inject(AppLockService);
  private readonly readOnceUnlocked = effect(() => { if (!this.lockSvc.locked()) this.markReadIfVisible(); });
  private embedSessionSvc = inject(EmbedSessionOverrideService);
  private toastCtrl       = inject(ToastController);
  private peerRecoverySvc = inject(PeerMessageRecoveryService);

  readonly presenceSvc = inject(PresenceService);
  readonly bpSvc       = inject(BreakpointService);
  private i18n         = inject(TranslateService);

  conversation:    ConversationListItem | null = null;
  displayMessages: DisplayMessage[] = [];
  /** Kept on this device, and not shown yet. */
  hasOlder = false;
  private shown = PAGE;
  /** The end of the conversation is on screen: it stays so when messages come. */
  private isFollowing = true;
  replyingTo:      MessageReplyTo | null = null;
  loading          = false;
  sending          = false;
  error            = '';
  // Typed failure of the initial conversation load (distinct from `error`,
  // which covers send/restore failures). Drives a specific message + a Retry
  // button instead of one generic "Could not load conversation."
  loadError:       'offline' | 'auth' | 'not-found' | 'generic' | null = null;
  mlsGroupReady    = true;
  reestablishing   = false;
  typingUsers$!:   Observable<string[]>;
  typingNames$!:   Observable<string>;
  get receiptStatusForLast(): 'read' | 'delivered' | 'sent' {
    if (this.isLastMessageRead) return 'read';
    if (this.isLastMessageDelivered) return 'delivered';
    return 'sent';
  }

  get isLastMessageRead(): boolean {
    const lastSent = this.lastSentMessageId;
    if (!lastSent) return false;
    const partnerDid = this.conversation?.participant.did;
    if (!partnerDid) return false;
    return this.receiptsSvc.isReadByPartner(this.conversationId, lastSent, partnerDid);
  }

  get isLastMessageDelivered(): boolean {
    const lastSent = this.lastSentMessageId;
    if (!lastSent) return false;
    return this.receiptsSvc.isDeliveredToPartner(this.conversationId, lastSent);
  }

  protected conversationId  = '';
  private subs              = new Subscription();
  private knownIds          = new Set<string>();
  /** Failed on the way: sent again when the network is back. */
  private toSendAgain       = new Set<string>();
  private ensureGroupAbort: AbortController | null = null;

  // Ionic keeps this page instance alive in its navigation stack instead of
  // destroying it on "back" (see stack-controller in @ionic/angular) — so
  // ngOnInit/ngOnDestroy only fire once, on the very first visit. Socket
  // subscriptions are therefore opened in ionViewWillEnter and closed in
  // ionViewWillLeave, so they don't leak (and don't double-fire) across
  // repeated visits to a cached conversation instance.
  async ionViewWillEnter(): Promise<void> {
    const currentConvId = this.route.snapshot.paramMap.get('id') ?? '';
    this.conversationId = currentConvId;
    if (!currentConvId) {
      this.error = 'Invalid conversation.';
      return;
    }
    this.typingUsers$ = this.typingSvc.typingUsers$(currentConvId);
    this.typingNames$ = this.typingUsers$.pipe(
      map(dids => dids
        .map(did => this.resolveMember(did)?.displayName || this.resolveMember(did)?.handle)
        .filter((n): n is string => !!n)
        .join(', ')),
    );

    // Reset for the (possibly different) conversation this page instance is now
    // showing — before the MLS catch-up calls below, so a FAILED detected during
    // THIS visit isn't immediately clobbered back to true by loadHistory().
    this.mlsGroupReady = true;
    this.displayMessages = [];
    this.shown = PAGE;
    this.hasOlder = false;
    this.isFollowing = true;
    // Nothing may be written to the one shown before.
    if (this.conversation?.id !== currentConvId) this.conversation = null;

    // Forensic audit finding F15: unsubscribe the previous instance first --
    // two ionViewWillEnter calls without an intervening ionViewWillLeave
    // (e.g. the supersession early-return below, which skips
    // ionViewWillLeave entirely) used to drop the old Subscription object
    // without closing it, leaving its socket handlers (welcomeNew$,
    // messageNew$, ...) live and duplicated alongside the new ones.
    this.subs.unsubscribe();
    this.subs = new Subscription();
    this.subscribeToSocket();

    await this.loadConversation(currentConvId);
  }

  // Retry affordance for a failed initial load (see loadError).
  async retryLoad(): Promise<void> {
    await this.loadConversation(this.conversationId);
  }

  private async loadConversation(currentConvId: string): Promise<void> {
    this.loadError = null;
    this.loading = true;
    try {
      const conversation = await firstValueFrom(
        this.convSvc.getConversationById(currentConvId),
      );
      if (this.conversationId !== currentConvId) return;
      this.conversation = conversation;

      const user   = this.authSvc.currentUser();
      const device = this.authSvc.currentDevice();

      // Root Cause #3 fallback (Phase 9/10, see AUDIT_02/04/05): this
      // conversation was already recreated (e.g. superseded while this device
      // was offline and missed the live 'conversation:superseded' event).
      // Splice its history into the successor and redirect there instead of
      // trying to establish MLS on a conversation that's permanently done.
      const supersededBy = this.conversation.supersededByConversationId;
      if (supersededBy) {
        if (user && device) {
          await this.messageCacheSvc.initialize(user.did, device.id);
          if (this.conversationId !== currentConvId) return;
          try {
            await this.messageCacheSvc.spliceHistory(currentConvId, supersededBy);
          } catch (err) {
            if (!environment.production) console.error('[Conversation] supersession splice failed:', err);
          }
        }
        if (this.conversationId !== currentConvId) return;
        await this.router.navigateByUrl(ROUTES.conversation(supersededBy), { replaceUrl: true });
        void this.showRecreatedNotice();
        return;
      }

      if (user && device) {
        await this.messageCacheSvc.initialize(user.did, device.id);
        if (this.conversationId !== currentConvId) return;

        try {
          await this.outboxRepo.initialize(user.did, device.id);
          if (this.conversationId !== currentConvId) return;
          // What could not be sent, here or before this conversation was started again.
          // The user sends it again: it keeps its id, so it cannot be posted twice.
          const unsent = [
            ...(conversation.predecessorConversationId ? await this.outboxRepo.getByConversation(conversation.predecessorConversationId) : []),
            ...await this.outboxRepo.getByConversation(currentConvId),
          ];
          if (this.conversationId !== currentConvId) return;
          for (const { localId: id, plaintext, createdAt } of unsent) this.showOutgoing({ id, plaintext, createdAt }, { failed: true });
        } catch (err) {
          if (!environment.production) console.warn('[Conversation] unsent messages not loaded:', err);
        }

        // This device may have missed the recreation entirely: it wasn't
        // connected for the live 'conversation:superseded' event AND it
        // never navigated to the old conversation's URL (e.g. it opened this
        // successor directly from the conversation list). spliceHistory() is
        // idempotent (skips ids it already copied), so it's safe to run this
        // unconditionally on every load rather than only once.
        const predecessorId = this.conversation.predecessorConversationId;
        if (predecessorId) {
          try {
            await this.messageCacheSvc.spliceHistory(predecessorId, currentConvId);
          } catch (err) {
            if (!environment.production) console.error('[Conversation] predecessor splice failed:', err);
          }
        }

        try {
          // Type-mechanical adaptation only (P1 fix): fetchAndProcessPendingWelcome()
          // now returns a semantic result, not a boolean. This call site was
          // never vulnerable to the P1 bug -- catchUpMissedCommits() below
          // always runs unconditionally regardless of this value -- so
          // `hadWelcome` preserves the EXACT prior boolean meaning (true
          // whenever a pending Welcome was seen and processed without
          // throwing, i.e. any outcome other than 'none'), not narrowed to
          // 'joined' only.
          const welcomeResult = await this.coordinator.fetchAndProcessPendingWelcome(currentConvId, user, device);
          const hadWelcome = welcomeResult !== 'none';
          if (this.conversationId !== currentConvId) return;

          // Even with no pending Welcome, this device may simply have no local
          // MLS group state for this conversation (EMPTY/lost-state case). MBK
          // restore is an independent recovery path for exactly that -- attempt
          // it here too, not only after a Welcome. Skip conversations already
          // known FAILED: those have their own dedicated self-heal path, and a
          // restore would be a no-op there anyway.
          const missingGroupState = !hadWelcome
            && !this.coordinator.isConversationFailed(currentConvId)
            && !(await this.coordinator.canProvision(currentConvId, user, device));
          if (this.conversationId !== currentConvId) return;

          if ((hadWelcome || missingGroupState) && this.syncSvc.isMbkAvailable()) {
            await this.syncSvc.restore();
            if (this.conversationId !== currentConvId) return;
          }
        } catch (err) {
          if (!environment.production) console.warn('[MLS] fetchAndProcessPendingWelcome failed:', err);
        }
        try {
          await this.coordinator.catchUpMissedCommits(currentConvId, user, device);
        } catch (err) {
          if (!environment.production) console.warn('[MLS] catchUpMissedCommits failed:', err);
        }
      }

      if (this.conversationId !== currentConvId) return;
      await this.loadHistory();
      if (this.conversationId !== currentConvId) return;
      // Only show the "Restore encryption" button when the conversation has
      // explicitly transitioned to FAILED. An Empty state (e.g. a device that
      // has just been switched / not yet provisioned and is waiting for its
      // Welcome) is neither ready nor failed — the button must not appear for
      // it, since encryption will establish transparently on first send.
      // Conflating Empty with Failed here was the root cause of the button
      // reappearing every time the active device changed (multi-device bug).
      this.mlsGroupReady = !this.coordinator.isConversationFailed(currentConvId);
      this.markReadIfVisible();
      void this.checkKeys(conversation);
    } catch (err) {
      if (!this.connectivitySvc.online())            this.loadError = 'offline';
      else if (!this.authSvc.isAuthenticated())      this.loadError = 'auth';
      else if (err instanceof HttpErrorResponse && err.status === 404) this.loadError = 'not-found';
      else                                          this.loadError = 'generic';
      if (!environment.production) console.warn('[Conversation] load failed:', this.loadError, err);
    } finally {
      this.loading = false;
      this.cdr.detectChanges();
      this.scrollToBottom();
    }
  }

  ionViewDidEnter(): void {
    void this.followScroll();
    this.scrollToBottom();
  }

  async ionViewWillLeave(): Promise<void> {
    this.typingSvc.stopTyping(this.conversationId);
    this.markReadIfVisible();
    this.subs.unsubscribe();
    // "Load once" embeds are for this visit only -- don't let them silently
    // keep auto-loading if the user comes back to this conversation later.
    this.embedSessionSvc.clear();

  }

  // Defensive: only reached if the page is truly destroyed (e.g. Ionic evicts
  // it from the stack). ionViewWillLeave already unsubscribes on every visit,
  // so this is a no-op in the common case.
  ngOnDestroy(): void {
    this.ensureGroupAbort?.abort();
    this.ensureGroupAbort = null;
    this.subs.unsubscribe();
  }

  getDateSeparator(index: number): string | null {
    const msg = this.displayMessages[index];
    if (!msg) return null;
    if (index === 0) return this.dateLabel(msg.createdAt);
    const prev = this.displayMessages[index - 1];
    if (!prev) return null;
    const d1 = new Date(msg.createdAt).toDateString();
    const d2 = new Date(prev.createdAt).toDateString();
    return d1 !== d2 ? this.dateLabel(msg.createdAt) : null;
  }

  private dateLabel(ts: number): string {
    const d = new Date(ts);
    const today = new Date();
    if (d.toDateString() === today.toDateString()) return this.i18n.instant('conversation.today');
    const yesterday = new Date(today);
    yesterday.setDate(today.getDate() - 1);
    if (d.toDateString() === yesterday.toDateString()) return this.i18n.instant('conversation.yesterday');
    return d.toLocaleDateString(this.i18n.currentLang() === 'fr' ? 'fr-FR' : 'en-US', { weekday: 'long', day: 'numeric', month: 'long' });
  }

  async sendMessage(text: string): Promise<void> {
    if (!text || this.sending) return;
    const replyTo = this.replyingTo;
    this.replyingTo = null;
    await this.deliver(newMessage(MessagePayloadHelper.encodeChatMessage(text, replyTo ?? undefined)));
  }

  async sendPlace(place: PlaceData): Promise<void> {
    if (place) await this.deliver(newMessage(MessagePayloadHelper.encodePlaceMessage(place)));
  }

  async retrySendMessage({ id, rawText, createdAt }: DisplayMessage): Promise<void> {
    if (rawText) await this.deliver({ id, plaintext: rawText, createdAt });
  }

  private async deliver(message: OutgoingMessage): Promise<void> {
    const { conversation } = this;
    if (!conversation || this.sending) return;

    this.sending = true;
    this.error   = '';
    this.knownIds.add(message.id); // this method shows it, not the realtime event
    this.toSendAgain.delete(message.id);
    this.showOutgoing(message, { pending: true });
    this.scrollToBottom();
    try {
      if (!this.ensureGroupAbort || this.ensureGroupAbort.signal.aborted) {
        this.ensureGroupAbort = new AbortController();
      }
      const sent = await this.exchange.send(conversation, message, this.ensureGroupAbort.signal);
      if (this.conversationId !== conversation.id) return;
      this.upsertDisplay(sent);
      this.scrollToBottom();
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (!environment.production) console.error('[ConversationPage] message not sent:', err);
      if (this.conversationId !== conversation.id) return;
      this.showOutgoing(message, { failed: true });
      if (isNetworkFailure(err)) this.toSendAgain.add(message.id);
      this.error = this.i18n.instant(isBlockedError(err) ? 'conversation.cannot_write' : 'conversation.send_failed');
    } finally {
      this.sending = false;
      this.cdr.detectChanges();
    }
  }

  private showOutgoing({ id, plaintext, createdAt }: OutgoingMessage, state: { pending?: boolean; failed?: boolean }): void {
    if (MessagePayloadHelper.parseMessagePayload(plaintext).type === 'reaction') return;
    const shown = this.toDisplayMessage(this.buildCached(id, this.conversationId, '', this.currentUserId, plaintext, true, false, createdAt));
    this.putDisplayed({ ...shown, pending: false, ...state, rawText: plaintext });
  }

  private putDisplayed(message: DisplayMessage): void {
    const idx = this.displayMessages.findIndex(m => m.id === message.id);
    if (idx !== -1) this.displayMessages[idx] = message;
    else this.displayMessages.push(message);
  }

  /** The cached messages, and those not sent yet. */
  /** @returns what is shown, also what cannot be read */
  private async showCached(): Promise<CachedMessage[]> {
    const conversationId = this.conversationId;
    const { size } = await this.messageCacheSvc.getAllIds(conversationId);
    let messages: CachedMessage[], shown: DisplayMessage[];
    do {
      ({ messages } = await this.messageCacheSvc.getMessages(conversationId, this.shown, true));
      if (this.conversationId !== conversationId) return [];
      shown = this.processMessagesAndFilterReactions(messages);
      this.hasOlder = size > this.shown;
      // Reactions and deleted messages fill no line.
    } while (this.hasOlder && shown.length < PAGE / 2 && (this.shown += PAGE));
    const cached = new Set(messages.map(({ id }) => id));
    this.displayMessages = [
      ...shown,
      ...this.displayMessages.filter(({ id, pending, failed }) => (pending || failed) && !cached.has(id)),
    ].sort((a, b) => a.createdAt - b.createdAt);
    this.follow();
    return messages;
  }

  async showOlder(): Promise<void> {
    const scroller = await this.ionContent.getScrollElement();
    this.isFollowing = false;
    this.shown += PAGE;
    const fromEnd = scroller.scrollHeight - scroller.scrollTop;
    await this.showCached();
    this.cdr.detectChanges();
    // What was being read stays in place.
    scroller.scrollTop = scroller.scrollHeight - fromEnd;
  }

  /** A contact's key that changed is reported through warning. */
  private async checkKeys({ members, participant }: ConversationListItem): Promise<void> {
    const identity = this.identitySvc.require();
    for (const { did } of members ?? [participant]) {
      if (did !== identity.did) await identity.checkPublishedKey(did).catch(err => console.warn('[ConversationPage] key not checked:', err));
    }
  }

  // Who this device was not told about, or whose key is not the one it knows.

  /** Nothing is sent before the user decides. */
  get warning(): { text: string; accept: (() => Promise<void>) | null } | null {
    const { conversation } = this;
    if (!conversation) return null;
    const people = conversation.members ?? [conversation.participant];
    const nameOf = (did: string) => {
      const person = people.find(member => member.did === did);
      return person?.displayName || person?.handle || did;
    };
    const strangers = this.identitySvc.unapproved()[conversation.id];
    if (strangers) {
      const names = strangers.map(nameOf).join(', ');
      return conversation.type === 'group'
        ? { text: this.i18n.instant('conversation.warning.newcomer', { names }), accept: () => this.identitySvc.approveMembers(conversation.id) }
        : { text: this.i18n.instant('conversation.warning.unapproved', { names }), accept: null };
    }
    const changed = people.find(({ did }) => this.identitySvc.keyChanges()[did]);
    return changed
      ? { text: this.i18n.instant('conversation.warning.key_changed', { name: nameOf(changed.did) }), accept: () => this.identitySvc.acceptKey(changed.did) }
      : null;
  }

  async acceptWarning(accept: () => Promise<void>): Promise<void> {
    const { conversation } = this;
    if (!conversation) return;
    try {
      await accept();
      await this.exchange.ready(conversation);
      await this.loadHistory();
    } catch (err) {
      console.warn('[ConversationPage] not secured after the user accepted:', err);
    }
    this.cdr.detectChanges();
  }

  // ── Private ───────────────────────────────────────────────────────────────

  private async loadHistory(): Promise<void> {
    const currentConvId = this.conversationId;
    const user   = this.authSvc.currentUser();
    const device = this.authSvc.currentDevice();
    if (!user || !device) return;

    // [1] Show cached messages immediately — no MLS calls.
    const shown = await this.showCached();
    if (this.conversationId !== currentConvId) return;

    // [2] Fetch the server's messages for gap detection, sender info repair, and placeholder recovery.
    const page = await firstValueFrom(this.convSvc.getMessages(currentConvId));
    if (this.conversationId !== currentConvId) return;

    // [3] Get all cached IDs (not just displayed 50) for accurate gap detection.
    const allCachedIds = await this.messageCacheSvc.getAllIds(currentConvId);
    if (this.conversationId !== currentConvId) return;

    // Away for more than one page: go back to what this device knows.
    const clearedAt = this.messageCacheSvc.getHistoryClearedAt(currentConvId);
    const isCleared = (msg: MessageItem) => clearedAt !== null && msg.createdAt <= clearedAt;
    const isKnown = (msg: MessageItem) => allCachedIds.has(msg.id) || isCleared(msg);
    const upTo = this.messageCacheSvc.getReadUpTo(currentConvId);
    const newest = page.data.at(-1)?.createdAt;
    const isReached = (msg: MessageItem) => isCleared(msg) || (upTo === null ? isKnown(msg) : msg.createdAt < upTo);
    let { cursor, hasMore } = page;
    while (allCachedIds.size > 0 && hasMore && cursor && !page.data.some(isReached)) {
      const older = await firstValueFrom(this.convSvc.getMessages(currentConvId, cursor));
      if (this.conversationId !== currentConvId) return;
      page.data.unshift(...older.data);
      ({ cursor, hasMore } = older);
    }

    // [4] Repair sender info for cached messages that predate migration 0004.
    // senderDid is now returned by the server — update any cached record that lacks it.
    let senderUpdated = false;
    for (const msg of page.data) {
      if (allCachedIds.has(msg.id) && msg.senderDid) {
        const changed = await this.messageCacheSvc.updateSenderDid(
          msg.id,
          msg.senderDid,
          msg.senderDid === user.did,
        );
        if (this.conversationId !== currentConvId) return;
        if (changed) senderUpdated = true;
      }
    }
    if (senderUpdated) {
      await this.showCached();
      if (this.conversationId !== currentConvId) return;
    }

    // [4.5] Attempt to recover orphaned own-device placeholders AND messages
    // already marked undecryptable. Own-device orphans are cached without
    // plaintext because the socket handler previously did not attempt MLS
    // decryption for messages from other own devices. Messages already marked
    // undecryptable were classified as a "permanent" MLS error (e.g.
    // EpochTooOld) at the time — but that classification only means "not
    // retryable right now", not "provably impossible forever": if the group
    // has since healed (a pending Welcome was processed after this message's
    // first attempt), a fresh decrypt can succeed. Neither category was ever
    // consumed successfully, so retrying doesn't touch an already-used ratchet
    // generation the way re-decrypting a *successful* past message would.
    const orphans = shown.filter(
      m => m.deletedAt === null && !m.id.startsWith('spliced:') && (
        (m.isMine && m.plaintext === '' && !m.undecryptable) ||
        m.undecryptable
      ),
    );
    if (orphans.length > 0) {
      const serverMsgById = new Map(page.data.map(m => [m.id, m]));
      let anyFixed = false;
      for (const orphan of orphans) {
        const serverMsg = serverMsgById.get(orphan.id);
        if (!serverMsg) {
          if (orphan.undecryptable && !orphan.isMine) {
            this.peerRecoverySvc.requestResend(currentConvId, orphan.id);
          }
          continue;
        }
        const read = await this.exchange.receive(serverMsg);
        if (this.conversationId !== currentConvId) return;
        if (read?.plaintext) anyFixed = true;
      }
      if (anyFixed) {
        await this.showCached();
        if (this.conversationId !== currentConvId) return;
      }
    }

    // [4.6] Retry cloud-backup recovery for messages still marked
    // undecryptable after [4.5] (MLS decrypt retry) -- covers placeholders
    // written by recoverMissingHistoryBeforeClear() when the group's keys
    // were already gone AND the MBK wasn't unlocked yet at that time. No-op
    // (and cheap) if the MBK still isn't available now.
    const healedCount = await this.coordinator.retryUndecryptableViaCloudBackup(currentConvId, user, device);
    if (this.conversationId !== currentConvId) return;
    if (healedCount > 0) {
      await this.showCached();
      if (this.conversationId !== currentConvId) return;
    }

    // [5] Missing = on server but not in cache and not already being handled by socket.
    // Messages at/before the last local-history-clear watermark are excluded: they were
    // already decrypted once before being cleared, so their MLS ratchet generation is
    // already consumed and re-decrypting them would fail with EpochMismatch.
    const missing = page.data.filter(m =>
      !isKnown(m) &&
      !this.knownIds.has(m.id),
    );

    // [6] Mark all server IDs as known after computing missing so socket won't reprocess them.
    for (const msg of page.data) {
      this.knownIds.add(msg.id);
    }

    // Those the realtime event is dealing with are not kept yet.
    let isComplete = page.data.every(msg => isKnown(msg) || missing.includes(msg));

    // [7] Process missing in ASC order (getMessages guarantees ASC — required for ratchet).
    const newMessages: CachedMessage[] = [];
    for (const [i, msg] of missing.entries()) {
      let cached: CachedMessage | null;
      try {
        cached = await this.exchange.receive(msg);
      } catch (err) {
        // Looked for again next time.
        for (const { id } of missing.slice(i)) this.knownIds.delete(id);
        throw err;
      }
      if (this.conversationId !== currentConvId) return;
      // Null: queued by the coordinator, shown through pendingDecryptReplayed$ once the group is ready.
      if (cached) newMessages.push(cached);
      else isComplete = false;
    }
    if (isComplete && newest !== undefined) this.messageCacheSvc.setReadUpTo(currentConvId, newest);

    // [8] Merge gap messages using upsert to prevent duplicates (e.g. socket race).
    if (newMessages.length > 0) {
      for (const m of newMessages) {
        this.upsertDisplay(m);
      }
      this.displayMessages.sort((a, b) => a.createdAt - b.createdAt);
      this.follow();
      // One received before more than 200 others could not be read then. Shown through pendingDecryptReplayed$.
      await this.exchange.retryUnreadable(currentConvId);
    }
  }

  get lastSentMessageId(): string | null {
    for (let i = this.displayMessages.length - 1; i >= 0; i--) {
      const m = this.displayMessages[i]!;
      if (m.isMine && !m.pending) return m.id;
    }
    return null;
  }

  // "Mine" messages are always the same sender (self) regardless of whether
  // senderDid happens to be populated yet (e.g. an optimistic pending entry) --
  // only messages from OTHERS need the senderDid check, which is what breaks
  // a run correctly when a group conversation has multiple non-mine senders.
  private isSameSender(a: DisplayMessage, b: DisplayMessage): boolean {
    if (a.isMine !== b.isMine) return false;
    return a.isMine || a.senderDid === b.senderDid;
  }

  getMessagePosition(index: number): 'first' | 'middle' | 'last' | 'single' {
    const current = this.displayMessages[index];
    if (!current) return 'single';

    const prev = this.displayMessages[index - 1];
    const next = this.displayMessages[index + 1];

    const isPrevSame = !!prev && this.isSameSender(prev, current);
    const isNextSame = !!next && this.isSameSender(next, current);

    if (isPrevSame && isNextSame) return 'middle';
    if (isPrevSame) return 'last';
    if (isNextSame) return 'first';
    return 'single';
  }

  openPopover(event: Event): void {
    if (this.optionsPopover) {
      this.optionsPopover.event = event;
      void this.optionsPopover.present();
    }
  }

  viewProfile(): void {
    const partnerDid = this.conversation?.participant.did;
    if (partnerDid) {
      void this.router.navigate([ROUTES.contact(partnerDid)]);
    }
  }

  showMembersModal = false;
  changingMembers = false;
  contacts: ConversationParticipant[] | null = null;

  get selfDid(): string {
    return this.authSvc.currentUser()?.did ?? '';
  }

  get groupParticipantNames(): string {
    if (this.conversation?.name) return this.conversation.name;
    const selfDid = this.selfDid;
    return (this.conversation?.members ?? [])
      .filter(m => m.did !== selfDid)
      .map(m => m.displayName || m.handle)
      .join(', ');
  }

  resolveMember(did: string | undefined): ConversationParticipant | undefined {
    if (!did || !this.conversation) return undefined;
    const { members, participant } = this.conversation;
    return (members ?? [participant]).find(m => m.did === did);
  }

  close(): void {
    void this.router.navigate([ROUTES.conversations]);
  }

  senderNameFor(msg: DisplayMessage): string | null {
    return msg.isMine || this.conversation?.type !== 'group' ? null : this.nameOf(msg);
  }

  nameOf(msg: DisplayMessage): string | null {
    const member = this.resolveMember(msg.senderDid);
    return member?.displayName || member?.handle || null;
  }

  senderAvatarFor(msg: DisplayMessage): string | null {
    if (msg.isMine) return null;
    return this.resolveMember(msg.senderDid)?.avatarUrl ?? null;
  }

  openMembersModal(): void {
    if (this.conversation?.type === 'group') {
      this.showMembersModal = true;
    }
  }

  closeMembersModal(): void {
    this.showMembersModal = false;
    this.contacts = null;
  }

  onRenameGroup(newName: string): void {
    if (!this.conversationId || !this.conversation || this.conversation.type !== 'group') return;
    this.convSvc.updateGroupName(this.conversationId, newName).subscribe({
      next: (updated) => {
        if (this.conversation) {
          this.conversation = { ...this.conversation, name: updated.name };
        }
      },
      error: (err) => {
        if (!environment.production) console.error('[ConversationPage] updateGroupName failed:', err);
      },
    });
  }

  get peerName(): string {
    const { displayName = null, handle = '' } = this.conversation?.participant ?? {};
    return displayName || handle;
  }

  isMuted(): boolean {
    return this.conversation?.muted ?? false;
  }

  async toggleMute(): Promise<void> {
    const muted = !this.isMuted();
    await this.change(conversation => firstValueFrom(this.convSvc.muteConversation(conversation.id, muted)).then(() => ({ muted })));
  }

  async unblock(): Promise<void> {
    await this.change(({ participant }) => firstValueFrom(this.convSvc.blockContact(participant.did, false)).then(() => ({ blocked: false })));
  }

  async loadContacts(): Promise<void> {
    await this.change(async () => {
      const { bluvyContacts } = await this.contactsSvc.sync(this.selfDid);
      this.contacts = bluvyContacts;
      return {};
    });
  }

  async addMember(person: ConversationParticipant): Promise<void> {
    if (!confirm(this.i18n.instant('conversation.add_confirm', { name: person.displayName || person.handle }))) return;
    await this.change(conversation => this.changesSvc.addMember(conversation, person.did));
  }

  async removeMember(person: ConversationParticipant): Promise<void> {
    if (!confirm(this.i18n.instant('conversation.remove_confirm', { name: person.displayName || person.handle }))) return;
    await this.change(async conversation => ({ members: (await this.changesSvc.removeMember(conversation, person.did)).members }));
  }

  async leaveGroup(): Promise<void> {
    if (!confirm(this.i18n.instant('conversation.leave_confirm'))) return;
    await this.change(({ id }) => this.changesSvc.leave(id).then(() => ({})));
  }

  private async change(action: (conversation: ConversationListItem) => Promise<Partial<ConversationListItem>>): Promise<void> {
    const { conversation } = this;
    if (!conversation || this.changingMembers) return;
    this.changingMembers = true;
    try {
      const changed = await action(conversation);
      if (this.conversation?.id === conversation.id) this.conversation = { ...this.conversation, ...changed };
    } catch (err) {
      console.error('[ConversationPage] change refused:', err);
      const toast = await this.toastCtrl.create({
        message: this.i18n.instant(isBlockedError(err) ? 'conversation.cannot_add' : 'conversation.change_failed'),
        duration: 4000, position: 'bottom', color: 'danger',
      });
      await toast.present();
    } finally {
      this.changingMembers = false;
      this.cdr.detectChanges();
    }
  }

  async clearLocalHistoryPrompt(): Promise<void> {
    const confirmClear = confirm(this.i18n.instant('conversation.confirm_clear_history'));
    if (!confirmClear) return;

    const user = this.authSvc.currentUser();
    const device = this.authSvc.currentDevice();
    if (!user || !device) return;

    await this.messageCacheSvc.clearConversation(this.conversationId);
    this.displayMessages = [];
    this.cdr.markForCheck();
  }

  async deleteConversationPrompt(): Promise<void> {
    const confirmDelete = confirm(this.i18n.instant('conversation.confirm_delete'));
    if (!confirmDelete) return;

    // removed$ closes the page.
    await this.change(({ id }) => this.changesSvc.delete(id).then(() => ({})));
  }

  async toggleArchive(): Promise<void> {
    if (!this.conversation) return;
    const nextState = !this.conversation.archived;
    try {
      await firstValueFrom(this.convSvc.archiveConversation(this.conversationId, nextState));
      this.conversation.archived = nextState;
      this.cdr.markForCheck();
      if (nextState) {
        void this.router.navigate([ROUTES.conversations]);
      }
    } catch (e) {
      console.error('Failed to toggle archive state:', e);
      alert('Could not update archive state on server. Please try again.');
    }
  }

  private markReadIfVisible(): void {
    if (this.lockSvc.locked()) return;
    // Messages spliced in from a superseded conversation's history (see
    // MessageCacheService.spliceHistory) carry a synthetic client-only cache
    // key ("spliced:<newConvId>:<originalId>"), never a real server-side
    // message id. Sending one to markConversationRead makes the backend's
    // messageExistsInConversation() check fail silently (that id was never
    // inserted into the messages table under this conversationId), so the
    // read state never updates and the unread badge gets stuck forever --
    // skip them and report the most recent genuine message instead.
    const lastFromOther = [...this.displayMessages]
      .filter(m => !m.isMine && !m.pending && !m.id.startsWith('spliced:'))
      .at(-1);
    if (lastFromOther) {
      this.receiptsSvc.markConversationRead(this.conversationId, lastFromOther.id);
    }
  }

  private subscribeToSocket(): void {
    this.subs.add(
      this.socketSvc.receiptUpdate$.subscribe(payload => {
        if (payload.conversationId !== this.conversationId) return;
        this.cdr.detectChanges();
      }),
    );

    // Show messages replayed from the pending queue after a barrier is released.
    this.subs.add(
      this.coordinator.pendingDecryptReplayed$.subscribe(async event => {
        if (event.conversationId !== this.conversationId) return;
        for (const msg of event.messages) {
          await this.handleIncomingDecryptedMessage(msg);
        }
        this.displayMessages.sort((a, b) => a.createdAt - b.createdAt);
        this.cdr.detectChanges();
        this.follow();
      }),
    );

    this.subs.add(
      this.socketSvc.messageNew$.subscribe(async (msg: MessageNewPayload) => {
        if (msg.conversationId !== this.conversationId) return;
        if (this.knownIds.has(msg.id)) return;
        this.knownIds.add(msg.id);

        const device = this.authSvc.currentDevice();
        // Sent from here: deliver() shows it.
        if (!device || msg.senderDeviceId === device.id) return;

        const cached = await this.exchange.receive(msg);
        // Null: queued by the coordinator, shown through pendingDecryptReplayed$ once the group is ready.
        if (!cached) return;
        if (!cached.isMine) {
          this.socketSvc.sendMessageDelivered(msg.conversationId, msg.id, msg.senderDid);
        }
        if (this.conversationId !== msg.conversationId) return;
        await this.handleIncomingDecryptedMessage(cached);
      }),
    );

    this.subs.add(
      this.peerRecoverySvc.messageRecovered$.subscribe(cached => {
        if (cached.conversationId !== this.conversationId) return;
        const idx = this.displayMessages.findIndex(m => m.id === cached.id);
        if (idx !== -1) {
          this.displayMessages[idx] = this.toDisplayMessage(cached);
          this.cdr.detectChanges();
        }
      }),
    );

    this.subs.add(
      this.socketSvc.welcomeNew$.subscribe(async (payload: WelcomeNewPayload) => {
        if (payload.conversationId !== this.conversationId) return;
        const user   = this.authSvc.currentUser();
        const device = this.authSvc.currentDevice();
        if (!user || !device) return;
        try {
          await this.coordinator.processWelcome(
            payload.id,
            payload.welcome,
            this.conversationId,
            user,
            device,
          );
          // Re-restore from backup: A1 flushes pending messages before provisioning,
          // so by the time this device joins the group the backup is up to date.
          // This overwrites any undecryptable cache entries with backup plaintext.
          if (this.syncSvc.isMbkAvailable()) {
            await this.syncSvc.restore();
          }
          // Pending messages were replayed by coordinator.processWelcome() and display
          // was updated via pendingDecryptReplayed$. Load history to fill any server gaps.
          this.mlsGroupReady = true;
          await this.loadHistory();
        } catch (err) {
          if (!environment.production) console.error('[MLS] processWelcome failed:', err);
        }
      }),
    );

    this.subs.add(
      this.socketSvc.conversationUpdated$.subscribe(updated => {
        if (updated.id === this.conversationId && this.conversation) {
          this.conversation = { ...this.conversation, ...updated };
        }
      }),
    );

    // Deleted or left, here or on another device, or removed by the owner.
    this.subs.add(
      this.changesSvc.removed$.subscribe(id => {
        if (id !== this.conversationId || !this.conversation) return;
        this.showMembersModal = false;
        this.contacts = null;
        this.conversation = null;
        this.displayMessages = [];
        void this.router.navigate([ROUTES.conversations]);
        // Not asked for on this screen.
        if (!this.changingMembers) void this.toastCtrl.create({ message: this.i18n.instant('conversation.load_error.not_found'), duration: 4000, position: 'bottom' }).then(toast => toast.present());
      }),
    );

    this.subs.add(
      this.changesSvc.cleared$.subscribe(id => {
        if (id !== this.conversationId || !this.conversation) return;
        this.displayMessages = [];
        void this.loadHistory().catch(err => console.warn('[Conversation] history not reloaded:', err));
      }),
    );

    this.subs.add(
      this.socketSvc.connect$.subscribe(() => {
        const user   = this.authSvc.currentUser();
        const device = this.authSvc.currentDevice();
        if (!user || !device) return;
        const convId = this.conversationId;
        // F3: a welcome:new / message:new that fired while the socket was
        // down is never replayed on reconnect -- only catchUpMissedCommits
        // used to run here. Also pull any pending Welcome and re-attempt
        // messages still stuck as [Encrypted] for the conversation the user
        // is actually looking at (the global sweep has a 10-min cooldown and
        // may skip a quick reconnect).
        void (async () => {
          try {
            await this.coordinator.catchUpMissedCommits(convId, user, device);
            await this.coordinator.fetchAndProcessPendingWelcome(convId, user, device);
            await this.coordinator.replayPendingDecrypts(convId, user, device);
            await this.exchange.retryUnreadable(convId);
            const latest = await firstValueFrom(this.convSvc.getConversationById(convId));
            if (this.conversation?.id === convId) {
              this.conversation = latest;
              await this.loadHistory();
            }
            this.cdr.detectChanges();
          } catch (err) {
            if (!environment.production) console.warn('[MLS] reconnect recovery failed:', err);
          }
          for (const message of this.displayMessages.filter(({ id, failed }) => failed && this.toSendAgain.has(id))) {
            // Whoever the user has not accepted yet is theirs to decide about first.
            if (this.conversationId === convId && !this.warning) await this.retrySendMessage(message);
          }
        })();
      }),
    );

    this.subs.add(
      this.coordinator.conversationFailed$.subscribe(event => {
        if (event.conversationId !== this.conversationId) return;
        this.mlsGroupReady = false;
        this.cdr.detectChanges();
      }),
    );
  }

  private toDisplayMessage(msg: CachedMessage): DisplayMessage {
    let displayText: string;
    let replyTo = msg.replyTo ?? null;
    let place: PlaceData | null = null;

    if (msg.deletedAt !== null) displayText = '[Deleted]';
    else if (msg.undecryptable) displayText = '[Encrypted]';
    else {
      const parsed = MessagePayloadHelper.parseMessagePayload(msg.plaintext);
      if (parsed.type === 'chat') {
        displayText = parsed.text || (msg.isMine ? '[Sent]' : '');
        if (!replyTo && parsed.replyTo) {
          replyTo = parsed.replyTo;
        }
      } else if (parsed.type === 'place') {
        displayText = `📍 ${parsed.place.name}`;
        place = parsed.place;
      } else if (parsed.type === 'reaction') {
        displayText = '';
      } else {
        displayText = msg.plaintext;
      }
    }

    return {
      id: msg.id,
      displayText,
      isMine: msg.isMine,
      createdAt: msg.createdAt,
      pending: false,
      senderDid: msg.senderDid,
      replyTo,
      reactions: msg.reactions,
      place,
    };
  }


  onReplyToMessage(msg: DisplayMessage): void {
    const handle = this.conversation?.participant.handle;
    const mediaMatch = msg.displayText ? msg.displayText.match(/https?:\/\/[^\s]+\.(?:png|jpg|jpeg|gif|webp)/i) : null;
    this.replyingTo = {
      messageId: msg.id,
      senderDid: msg.senderDid || this.conversation?.participant.did || '',
      senderHandle: msg.isMine ? 'Vous' : (handle ? `@${handle}` : undefined),
      textSnippet: msg.displayText,
      mediaThumbnail: mediaMatch ? mediaMatch[0] : undefined,
    };
    this.cdr.detectChanges();
  }

  get currentUserId(): string {
    return this.authSvc.currentUser()?.did || '';
  }

  async onToggleReaction(msg: DisplayMessage, emoji: string): Promise<void> {
    const user   = this.authSvc.currentUser();
    const device = this.authSvc.currentDevice();
    if (!user || !device) return;

    const currentList = msg.reactions?.[emoji] ?? [];
    const hasReacted  = currentList.includes(user.did);
    const action      = hasReacted ? 'remove' : 'add';

    const updated = MessagePayloadHelper.applyReactionMutation(
      msg.reactions, user.did, emoji, action
    );
    msg.reactions = updated;

    const cached = await this.messageCacheSvc.getById(msg.id);
    if (cached) {
      cached.reactions = updated;
      await this.messageCacheSvc.store(cached);
    }
    this.cdr.detectChanges();

    const encoded = MessagePayloadHelper.encodeReactionMessage(msg.id, emoji, action);
    try {
      if (!this.conversation) return;
      const reaction = newMessage(encoded);
      this.knownIds.add(reaction.id);
      await this.exchange.send(this.conversation, reaction)
        .finally(() => this.outboxRepo.remove(reaction.id)); // not worth asking the user again
    } catch (err) {
      if (!environment.production) console.error('[ConversationPage] send reaction failed:', err);
    }
  }

  onJumpToReply(targetMessageId: string): void {
    const el = document.getElementById('msg-' + targetMessageId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.add('bubble--highlight');
      setTimeout(() => el.classList.remove('bubble--highlight'), 1500);
    }
  }

  private upsertDisplay(msg: CachedMessage): void {
    if (msg.plaintext) {
      const parsed = MessagePayloadHelper.parseMessagePayload(msg.plaintext);
      if (parsed.type === 'reaction') {
        return;
      }
    }
    this.putDisplayed(this.toDisplayMessage(msg));
  }

  private processMessagesAndFilterReactions(cachedMessages: CachedMessage[]): DisplayMessage[] {
    const reactionMapByMsgId = new Map<string, Record<string, string[]>>();

    for (const m of cachedMessages) {
      if (m.plaintext) {
        const parsed = MessagePayloadHelper.parseMessagePayload(m.plaintext);
        if (parsed.type === 'reaction') {
          const { targetMessageId, emoji, action } = parsed.reaction;
          const senderDid = m.senderDid || '';
          const currentReactions = reactionMapByMsgId.get(targetMessageId) || {};
          const updated = MessagePayloadHelper.applyReactionMutation(currentReactions, senderDid, emoji, action);
          reactionMapByMsgId.set(targetMessageId, updated);
        }
      }
    }

    const displayList: DisplayMessage[] = [];
    for (const m of cachedMessages) {
      const parsed = MessagePayloadHelper.parseMessagePayload(m.plaintext);
      if (parsed.type === 'reaction') {
        continue;
      }

      const dm = this.toDisplayMessage(m);
      const mergedReactions = reactionMapByMsgId.get(m.id) || m.reactions;
      if (mergedReactions) {
        dm.reactions = mergedReactions;
      }
      displayList.push(dm);
    }

    return displayList;
  }

  private async handleIncomingDecryptedMessage(cachedMsg: CachedMessage): Promise<void> {
    await this.messageCacheSvc.store(cachedMsg);

    if (cachedMsg.plaintext) {
      const parsed = MessagePayloadHelper.parseMessagePayload(cachedMsg.plaintext);
      if (parsed.type === 'reaction') {
        const { targetMessageId, emoji, action } = parsed.reaction;
        const senderDid = cachedMsg.senderDid || '';

        const target = this.displayMessages.find(m => m.id === targetMessageId);
        if (target) {
          target.reactions = MessagePayloadHelper.applyReactionMutation(
            target.reactions, senderDid, emoji, action
          );
        }

        const cachedTarget = await this.messageCacheSvc.getById(targetMessageId);
        if (cachedTarget) {
          cachedTarget.reactions = MessagePayloadHelper.applyReactionMutation(
            cachedTarget.reactions, senderDid, emoji, action
          );
          await this.messageCacheSvc.store(cachedTarget);
        }

        if (!cachedMsg.isMine) {
          this.receiptsSvc.markConversationRead(this.conversationId, cachedMsg.id);
        } else {
          this.markReadIfVisible();
        }

        this.cdr.detectChanges();
        return;
      }
    }

    this.upsertDisplay(cachedMsg);
    this.markReadIfVisible();
    this.cdr.detectChanges();
    this.follow();
  }

  private buildCached(
    id:             string,
    conversationId: string,
    senderDeviceId: string,
    senderDid:      string,
    plaintext:      string,
    isMine:         boolean,
    undecryptable:  boolean,
    createdAt:      number,
  ): CachedMessage {
    return {
      id,
      conversationId,
      senderDeviceId,
      senderDid,
      plaintext,
      isMine,
      undecryptable,
      cacheVersion:      1,
      encryptionVersion: 1,
      deletedAt:         null,
      createdAt,
      cachedAt:          Date.now(),
    };
  }

  // true once Option A (safe automatic re-provisioning) has failed/timed out
  // and the fallback recreate is underway -- drives the button's label so the
  // user isn't staring at an unexplained ~30s spinner (see AUDIT_02/04 Root
  // Cause #3 fix + the dev-session finding that this wait looked like "nothing
  // happens").
  recreatingFallback = false;

  async reestablishEncryption(): Promise<void> {
    const user           = this.authSvc.currentUser();
    const device         = this.authSvc.currentDevice();
    const participantDid = this.conversation?.participant.did;
    if (!user || !device || !participantDid) return;

    this.reestablishing   = true;
    this.recreatingFallback = false;
    this.error            = '';
    this.cdr.detectChanges();

    try {
      // Option A (see AUDIT_02/04 Root Cause #3 fix): safe automatic
      // re-provisioning. Succeeds quickly if another currently-connected
      // device of either account can help; otherwise ensureGroupReady times
      // out on its own bounded poll (~30s) rather than hanging forever.
      await this.coordinator.clearConversationGroup(this.conversationId, user, device);
      await this.exchange.ready(this.conversation!);
      this.mlsGroupReady = true;
      await this.loadHistory();
      this.reestablishing = false;
      this.cdr.detectChanges();
      return;
    } catch (err) {
      if (!environment.production) console.warn('[Conversation] reestablishEncryption: Option A failed, falling back to recreate:', err);
    }

    if (this.conversation?.type === 'group') {
      // Group conversations cannot be recreated via 1:1 recreate endpoint
      this.error = this.i18n.instant('conversation.restore_failed');
      this.reestablishing = false;
      this.cdr.detectChanges();
      return;
    }

    // Option B/C fallback (Phase 9, see AUDIT_04/05): no other device could
    // help -- explicitly recreate the conversation instead of leaving the
    // user stuck. Never deletes the old conversation or its messages;
    // splices the cached history into the new one so the thread stays
    // continuous, and uses neutral, non-technical copy (Phase 12) -- never
    // "reset"/"broken"/"fork".
    this.recreatingFallback = true;
    this.cdr.detectChanges();

    try {
      const result = await firstValueFrom(this.convSvc.recreateConversation(this.conversationId));
      await this.messageCacheSvc.spliceHistory(this.conversationId, result.newConversation.id);
      await this.router.navigateByUrl(ROUTES.conversation(result.newConversation.id), { replaceUrl: true });
      void this.showRecreatedNotice();
    } catch (err) {
      if (!environment.production) console.error('[Conversation] reestablishEncryption: recreate failed:', err);
      this.error = this.i18n.instant('conversation.restore_failed');
    } finally {
      this.reestablishing     = false;
      this.recreatingFallback = false;
      this.cdr.detectChanges();
    }
  }

  // Phase 12 (see AUDIT_05): neutral, non-technical notice shown when a
  // conversation was recreated -- never exposes "reset"/"broken"/"fork"/epoch/
  // commit/MLS terminology.
  private async showRecreatedNotice(): Promise<void> {
    try {
      const toast = await this.toastCtrl.create({
        message:  this.i18n.instant('conversation.recreated_notice'),
        duration: 3500,
        position: 'bottom',
        color:    'medium',
      });
      await toast.present();
    } catch {
      // Non-critical -- ignore.
    }
  }

  private async followScroll(): Promise<void> {
    const scroller = await this.ionContent.getScrollElement();
    let last = scroller.scrollTop;
    this.subs.add(fromEvent(scroller, 'scroll').subscribe(() => {
      const top = scroller.scrollTop, atBottom = scroller.scrollHeight - top - scroller.clientHeight < 80;
      // Only going up leaves the end: on the way down to it, more may come.
      if (atBottom || top < last) this.isFollowing = atBottom;
      last = top;
    }));
  }

  /** Not for someone reading older messages. */
  private follow(): void {
    if (this.isFollowing) this.scrollToBottom();
  }

  private scrollToBottom(): void {
    setTimeout(() => {
      void this.ionContent?.scrollToBottom(200);
    }, 50);
  }
}
