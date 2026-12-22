import { Injectable, inject } from '@angular/core';
import { MlsService as CoreMlsService } from './bluvy-crypto';
import { MlsRepository } from './mls.repository';
import { MlsStateStorageService } from './mls-state-storage.service';
import { MlsCryptoContextService } from './mls-crypto-context.service';
import { MlsBackupRegistry } from './mls-backup-registry.service';
import { MlsPendingCommitTracker } from './mls-pending-commit-tracker.service';
import { MlsWelcomeService } from './mls-welcome.service';
import { MlsCommitService } from './mls-commit.service';
import { MlsEpochConflictBus } from './mls-epoch-conflict-bus.service';
import { MlsMembershipService } from './mls-membership.service';
import { MlsMessageCryptoService } from './mls-message-crypto.service';

// Angular binding only. The code lives in bluvy-crypto, shared with the web client.
export type {
  PreparedConversationInitialization,
  PreparedConversationState,
  SerializedPrivateKeyPackage,
  SessionDevice,
  StoredKeyPackageRecord,
  StoredMlsState,
  UploadedKeyPackage,
  WelcomeProcessingResult,
} from './bluvy-crypto';

@Injectable({ providedIn: 'root' })
export class MlsService extends CoreMlsService {
  constructor() {
    super(inject(MlsRepository), inject(MlsStateStorageService), inject(MlsCryptoContextService), inject(MlsBackupRegistry), inject(MlsPendingCommitTracker), inject(MlsWelcomeService), inject(MlsCommitService), inject(MlsEpochConflictBus), inject(MlsMembershipService), inject(MlsMessageCryptoService));
  }
}
