import { Injectable, inject } from '@angular/core';
import { MlsCoordinatorService as CoreMlsCoordinatorService } from '../bluvy-crypto';
import { MlsService } from '../mls.service';
import { MessageCacheService } from '../../conversation/message-cache.service';
import { PendingDecryptRepository } from '../repositories/pending-decrypt.repository';
import { MlsWatchdogService } from '../watchdog/mls-watchdog.service';
import { ConversationsService } from '../../conversation/conversations.service';
import { MlsBackupRegistry } from '../mls-backup-registry.service';

// Angular binding only. The code lives in bluvy-crypto, shared with the web client.

@Injectable({ providedIn: 'root' })
export class MlsCoordinatorService extends CoreMlsCoordinatorService {
  constructor() {
    super(
      inject(MlsService),
      inject(MessageCacheService),
      inject(PendingDecryptRepository),
      inject(MlsWatchdogService),
      inject(ConversationsService),
      inject(MlsBackupRegistry),
    );
  }
}
