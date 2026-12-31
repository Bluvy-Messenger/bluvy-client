import { Injectable, NgZone, inject } from '@angular/core';
import { Subject, ReplaySubject, Observable } from 'rxjs';
import { io, Socket } from 'socket.io-client';
import { ApiClientService } from './api-client.service';
import type {
  MessageNewPayload, WelcomeNewPayload, DeviceNewPayload, MlsCommitPayload,
  PresenceSnapshotPayload, PresenceUpdatePayload,
  TypingStartPayload, TypingStopPayload, ReceiptUpdatePayload, ReceiptDeliveredPayload,
  ConversationNewPayload, ConversationUpdatedPayload, ConversationSupersededPayload, ConversationLeftPayload, ConversationClearedPayload, MlsRefillKeyPackagesPayload, DeviceRevokedPayload,
  MbkRotatedPayload, MessageResendRequestPayload, MessageResentPayload,
} from './socket.types';
import { SOCKET_EVENTS } from './socket.constants';
import {
  validateMessageNewPayload,
  validateWelcomeNewPayload,
  validateDeviceNewPayload,
  validateMlsCommitPayload,
  validatePresenceSnapshotPayload,
  validatePresenceUpdatePayload,
  validateTypingStartPayload,
  validateTypingStopPayload,
  validateReceiptUpdatePayload,
  validateReceiptDeliveredPayload,
  validateConversationNewPayload,
  validateConversationUpdatedPayload,
  validateConversationSupersededPayload,
  validateConversationLeftPayload,
  validateConversationClearedPayload,
  validateMlsRefillKeyPackagesPayload,
  validateDeviceRevokedPayload,
  validateMbkRotatedPayload,
  validateMessageResendRequestPayload,
  validateMessageResentPayload,
} from './socket.validator';

export type {
  MessageNewPayload, WelcomeNewPayload, DeviceNewPayload, MlsCommitPayload,
  PresenceSnapshotPayload, PresenceUpdatePayload,
  TypingStartPayload, TypingStopPayload, ReceiptUpdatePayload, ReceiptDeliveredPayload,
  ConversationNewPayload, ConversationSupersededPayload, MlsRefillKeyPackagesPayload, DeviceRevokedPayload,
  MbkRotatedPayload, MessageResendRequestPayload, MessageResentPayload,
} from './socket.types';

@Injectable({ providedIn: 'root' })
export class SocketService {
  private zone    = inject(NgZone);
  private apiClient = inject(ApiClientService);

  private socket: Socket | null = null;
  /** The connection wanted now: a new one after each disconnect(). */
  private connection: symbol | null = null;
  private _missedEvents = false;

  private readonly _messageNew          = new Subject<MessageNewPayload>();
  private readonly _welcomeNew          = new Subject<WelcomeNewPayload>();
  private readonly _deviceNew           = new Subject<DeviceNewPayload>();
  private readonly _mlsCommit           = new Subject<MlsCommitPayload>();
  private readonly _presenceSnapshot    = new ReplaySubject<PresenceSnapshotPayload>(1);
  private readonly _presenceUpdate      = new Subject<PresenceUpdatePayload>();
  private readonly _typingStart         = new Subject<TypingStartPayload>();
  private readonly _typingStop          = new Subject<TypingStopPayload>();
  private readonly _receiptUpdate       = new Subject<ReceiptUpdatePayload>();
  private readonly _receiptDelivered    = new Subject<ReceiptDeliveredPayload>();
  private readonly _conversationNew     = new Subject<ConversationNewPayload>();
  private readonly _conversationUpdated = new Subject<ConversationUpdatedPayload>();
  private readonly _conversationSuperseded = new Subject<ConversationSupersededPayload>();
  private readonly _conversationLeft    = new Subject<ConversationLeftPayload>();
  private readonly _conversationCleared = new Subject<ConversationClearedPayload>();
  private readonly _connect             = new Subject<void>();
  private readonly _reconnect           = new Subject<void>();
  private readonly _connectError        = new Subject<Error>();
  private readonly _mlsRefillKeyPackages = new Subject<MlsRefillKeyPackagesPayload>();
  private readonly _deviceRevoked       = new Subject<DeviceRevokedPayload>();
  private readonly _mbkRotated          = new Subject<MbkRotatedPayload>();
  private readonly _messageResendRequested = new Subject<MessageResendRequestPayload>();
  private readonly _messageResent       = new Subject<MessageResentPayload>();

  readonly messageNew$: Observable<MessageNewPayload> = this._messageNew.asObservable();
  readonly welcomeNew$:          Observable<WelcomeNewPayload>          = this._welcomeNew.asObservable();
  readonly deviceNew$:           Observable<DeviceNewPayload>           = this._deviceNew.asObservable();
  readonly mlsCommit$:           Observable<MlsCommitPayload>           = this._mlsCommit.asObservable();
  readonly presenceSnapshot$:    Observable<PresenceSnapshotPayload>    = this._presenceSnapshot.asObservable();
  readonly presenceUpdate$:      Observable<PresenceUpdatePayload>      = this._presenceUpdate.asObservable();
  readonly typingStart$:         Observable<TypingStartPayload>         = this._typingStart.asObservable();
  readonly typingStop$:          Observable<TypingStopPayload>          = this._typingStop.asObservable();
  readonly receiptUpdate$:       Observable<ReceiptUpdatePayload>       = this._receiptUpdate.asObservable();
  readonly receiptDelivered$:    Observable<ReceiptDeliveredPayload>    = this._receiptDelivered.asObservable();
  readonly conversationNew$:     Observable<ConversationNewPayload>     = this._conversationNew.asObservable();
  readonly conversationUpdated$: Observable<ConversationUpdatedPayload> = this._conversationUpdated.asObservable();
  readonly conversationSuperseded$: Observable<ConversationSupersededPayload> = this._conversationSuperseded.asObservable();
  readonly conversationLeft$:    Observable<ConversationLeftPayload>    = this._conversationLeft.asObservable();
  readonly conversationCleared$: Observable<ConversationClearedPayload> = this._conversationCleared.asObservable();
  /** Each time the connection opens. What happened just before was told to nobody. */
  readonly connect$:             Observable<void>                       = this._connect.asObservable();
  readonly reconnect$:           Observable<void>                       = this._reconnect.asObservable();
  readonly connectError$:        Observable<Error>                      = this._connectError.asObservable();
  readonly mlsRefillKeyPackages$: Observable<MlsRefillKeyPackagesPayload> = this._mlsRefillKeyPackages.asObservable();
  readonly deviceRevoked$:       Observable<DeviceRevokedPayload>       = this._deviceRevoked.asObservable();
  readonly mbkRotated$:          Observable<MbkRotatedPayload>          = this._mbkRotated.asObservable();
  readonly messageResendRequested$: Observable<MessageResendRequestPayload> = this._messageResendRequested.asObservable();
  readonly messageResent$:       Observable<MessageResentPayload>       = this._messageResent.asObservable();

  constructor() {
    // The next attempt may be 30 seconds away, or a dead connection not known yet.
    window.addEventListener('online', () => {
      if (this.socket) this.socket.disconnect().connect();
      else if (this.connection) void this.open(this.connection = Symbol());
    });
  }

  connect(): void {
    if (this.connection) return;
    void this.open(this.connection = Symbol());
  }

  private ticket(): Promise<{ url: string; ticket: string }> {
    return this.apiClient.post('/v1/realtime/ticket');
  }

  private async open(connection: symbol): Promise<void> {
    let first: { url: string; ticket: string } | null;
    try {
      first = await this.ticket();
    } catch (err) {
      if (this.connection !== connection) return;
      this._missedEvents = true;
      this._connectError.next(err as Error);
      setTimeout(() => { if (this.connection === connection) void this.open(connection); }, 30_000);
      return;
    }
    if (this.connection !== connection) return;

    // Each ticket opens one connection.
    const nextTicket = async () => {
      const { ticket } = first ?? await this.ticket();
      first = null;
      return ticket;
    };
    const { url } = first;
    const socket = this.socket = this.zone.runOutsideAngular(() =>
      io(url, {
        auth: (send: (data: Record<string, string>) => void) => {
          nextTicket().then(ticket => send({ ticket }), () => send({}));
        },
        transports:           ['websocket', 'polling'],
        tryAllTransports:     true, // else polling is never tried where WebSocket is refused
        reconnectionDelayMax: 30_000,
      }),
    );

    // Refused, or closed by the server: Socket.IO does not try again by itself.
    const retry = () => {
      if (this.socket !== socket) return;
      this._missedEvents = true;
      if (!socket.active) setTimeout(() => { if (this.socket === socket) socket.connect(); }, 5000 + Math.random() * 5000);
    };
    socket.on('disconnect', retry);

    this.socket.on(SOCKET_EVENTS.CONNECT, () => {
      const isReconnect = this._missedEvents;
      this._missedEvents = false;
      this.zone.run(() => {
        this._connect.next();
        if (isReconnect) this._reconnect.next();
      });
    });

    this.socket.on(SOCKET_EVENTS.CONNECT_ERROR, (err: Error) => {
      retry();
      this.zone.run(() => this._connectError.next(err));
    });

    this.socket.on(SOCKET_EVENTS.MESSAGE_NEW, (raw: MessageNewPayload) => {
      let data: MessageNewPayload;
      try { data = validateMessageNewPayload(raw); } catch { return; }
      this.zone.run(() => this._messageNew.next(data));
    });

    this.socket.on(SOCKET_EVENTS.WELCOME_NEW, (raw: WelcomeNewPayload) => {
      let data: WelcomeNewPayload;
      try { data = validateWelcomeNewPayload(raw); } catch { return; }
      this.zone.run(() => this._welcomeNew.next(data));
    });

    this.socket.on(SOCKET_EVENTS.DEVICE_NEW, (raw: DeviceNewPayload) => {
      let data: DeviceNewPayload;
      try { data = validateDeviceNewPayload(raw); } catch { return; }
      this.zone.run(() => this._deviceNew.next(data));
    });

    this.socket.on(SOCKET_EVENTS.MLS_COMMIT, (raw: MlsCommitPayload) => {
      let data: MlsCommitPayload;
      try { data = validateMlsCommitPayload(raw); } catch { return; }
      this.zone.run(() => this._mlsCommit.next(data));
    });

    this.socket.on(SOCKET_EVENTS.PRESENCE_SNAPSHOT, (raw: PresenceSnapshotPayload) => {
      let data: PresenceSnapshotPayload;
      try { data = validatePresenceSnapshotPayload(raw); } catch { return; }
      this.zone.run(() => this._presenceSnapshot.next(data));
    });

    this.socket.on(SOCKET_EVENTS.PRESENCE_UPDATE, (raw: PresenceUpdatePayload) => {
      let data: PresenceUpdatePayload;
      try { data = validatePresenceUpdatePayload(raw); } catch { return; }
      this.zone.run(() => this._presenceUpdate.next(data));
    });

    this.socket.on(SOCKET_EVENTS.TYPING_START, (raw: TypingStartPayload) => {
      let data: TypingStartPayload;
      try { data = validateTypingStartPayload(raw); } catch { return; }
      this.zone.run(() => this._typingStart.next(data));
    });

    this.socket.on(SOCKET_EVENTS.TYPING_STOP, (raw: TypingStopPayload) => {
      let data: TypingStopPayload;
      try { data = validateTypingStopPayload(raw); } catch { return; }
      this.zone.run(() => this._typingStop.next(data));
    });

    this.socket.on(SOCKET_EVENTS.RECEIPT_UPDATE, (raw: ReceiptUpdatePayload) => {
      let data: ReceiptUpdatePayload;
      try { data = validateReceiptUpdatePayload(raw); } catch { return; }
      this.zone.run(() => this._receiptUpdate.next(data));
    });

    this.socket.on(SOCKET_EVENTS.RECEIPT_DELIVERED, (raw: ReceiptDeliveredPayload) => {
      let data: ReceiptDeliveredPayload;
      try { data = validateReceiptDeliveredPayload(raw); } catch { return; }
      this.zone.run(() => this._receiptDelivered.next(data));
    });

    this.socket.on(SOCKET_EVENTS.CONVERSATION_NEW, (raw: ConversationNewPayload) => {
      let data: ConversationNewPayload;
      try { data = validateConversationNewPayload(raw); } catch { return; }
      this.zone.run(() => this._conversationNew.next(data));
    });

    this.socket.on(SOCKET_EVENTS.CONVERSATION_UPDATED, (raw: ConversationUpdatedPayload) => {
      let data: ConversationUpdatedPayload;
      try { data = validateConversationUpdatedPayload(raw); } catch { return; }
      this.zone.run(() => this._conversationUpdated.next(data));
    });

    this.socket.on(SOCKET_EVENTS.CONVERSATION_SUPERSEDED, (raw: ConversationSupersededPayload) => {
      let data: ConversationSupersededPayload;
      try { data = validateConversationSupersededPayload(raw); } catch { return; }
      this.zone.run(() => this._conversationSuperseded.next(data));
    });

    this.socket.on(SOCKET_EVENTS.CONVERSATION_LEFT, (raw: ConversationLeftPayload) => {
      let data: ConversationLeftPayload;
      try { data = validateConversationLeftPayload(raw); } catch { return; }
      this.zone.run(() => this._conversationLeft.next(data));
    });

    this.socket.on(SOCKET_EVENTS.CONVERSATION_CLEARED, (raw: ConversationClearedPayload) => {
      let data: ConversationClearedPayload;
      try { data = validateConversationClearedPayload(raw); } catch { return; }
      this.zone.run(() => this._conversationCleared.next(data));
    });

    this.socket.on(SOCKET_EVENTS.MLS_REFILL_KEY_PACKAGES, (raw: MlsRefillKeyPackagesPayload) => {
      let data: MlsRefillKeyPackagesPayload;
      try { data = validateMlsRefillKeyPackagesPayload(raw); } catch { return; }
      this.zone.run(() => this._mlsRefillKeyPackages.next(data));
    });

    this.socket.on(SOCKET_EVENTS.DEVICE_REVOKED, (raw: DeviceRevokedPayload) => {
      let data: DeviceRevokedPayload;
      try { data = validateDeviceRevokedPayload(raw); } catch { return; }
      this.zone.run(() => this._deviceRevoked.next(data));
    });

    this.socket.on(SOCKET_EVENTS.MBK_ROTATED, (raw: MbkRotatedPayload) => {
      let data: MbkRotatedPayload;
      try { data = validateMbkRotatedPayload(raw); } catch { return; }
      this.zone.run(() => this._mbkRotated.next(data));
    });

    this.socket.on(SOCKET_EVENTS.MESSAGE_RESEND_REQUESTED, (raw: MessageResendRequestPayload) => {
      let data: MessageResendRequestPayload;
      try { data = validateMessageResendRequestPayload(raw); } catch { return; }
      this.zone.run(() => this._messageResendRequested.next(data));
    });

    this.socket.on(SOCKET_EVENTS.MESSAGE_RESENT, (raw: MessageResentPayload) => {
      let data: MessageResentPayload;
      try { data = validateMessageResentPayload(raw); } catch { return; }
      this.zone.run(() => this._messageResent.next(data));
    });
  }

  disconnect(): void {
    const socket = this.socket;
    this.connection = null;
    this.socket = null;
    this._missedEvents = false;
    socket?.disconnect();
  }

  requestMessageResend(conversationId: string, messageId: string): void {
    this.apiClient.post(`/v1/conversations/${conversationId}/messages/${messageId}/request-resend`)
      .catch(err => console.warn('[Socket] resend not asked for:', err));
  }

  resendMessage(conversationId: string, messageId: string, ciphertext: string): void {
    this.apiClient.post(`/v1/conversations/${conversationId}/messages/${messageId}/resend`, { ciphertext })
      .catch(err => console.warn('[Socket] message not resent:', err));
  }

  sendTypingStart(conversationId: string): void {
    this.socket?.emit(SOCKET_EVENTS.TYPING_START, { conversationId });
  }

  sendTypingStop(conversationId: string): void {
    this.socket?.emit(SOCKET_EVENTS.TYPING_STOP, { conversationId });
  }

  sendMessageDelivered(conversationId: string, messageId: string, senderDid: string): void {
    this.socket?.emit(SOCKET_EVENTS.MESSAGE_DELIVERED, { conversationId, messageId, senderDid });
  }

  get connected(): boolean {
    return this.socket?.connected ?? false;
  }
}
