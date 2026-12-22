import { Injectable, inject } from '@angular/core';
import { PeerMessageRecoveryService as CorePeerMessageRecoveryService } from '../bluvy-crypto';
import { SocketService } from '../../infrastructure/socket.service';
import { MessageCacheService } from '../../conversation/message-cache.service';
import { MlsCoordinatorBase } from '../coordinator/mls-coordinator.base';
import { AuthService } from '../../auth/auth.service';
import { ConversationsService } from '../../conversation/conversations.service';
import { SyncService } from '../../sync/sync.service';

// Angular binding only. The code lives in bluvy-crypto, shared with the web client.

@Injectable({ providedIn: 'root' })
export class PeerMessageRecoveryService extends CorePeerMessageRecoveryService {
  constructor() {
    super(
      inject(SocketService),
      inject(MessageCacheService),
      inject(MlsCoordinatorBase),
      inject(AuthService),
      inject(ConversationsService),
      inject(SyncService),
    );
  }
}
