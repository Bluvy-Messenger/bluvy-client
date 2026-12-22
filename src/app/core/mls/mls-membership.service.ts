import { Injectable, inject } from '@angular/core';
import { MlsMembershipService as CoreMlsMembershipService } from './bluvy-crypto';
import { MlsRepository } from './mls.repository';
import { MlsStateStorageService } from './mls-state-storage.service';
import { MlsCryptoContextService } from './mls-crypto-context.service';
import { MlsBackupRegistry } from './mls-backup-registry.service';
import { MlsPendingCommitTracker } from './mls-pending-commit-tracker.service';
import { MlsCommitService } from './mls-commit.service';
import { MlsEpochConflictBus } from './mls-epoch-conflict-bus.service';

// Angular binding only. The code lives in bluvy-crypto, shared with the web client.

@Injectable({ providedIn: 'root' })
export class MlsMembershipService extends CoreMlsMembershipService {
  constructor() {
    super(inject(MlsRepository), inject(MlsStateStorageService), inject(MlsCryptoContextService), inject(MlsBackupRegistry), inject(MlsPendingCommitTracker), inject(MlsCommitService), inject(MlsEpochConflictBus));
  }
}
