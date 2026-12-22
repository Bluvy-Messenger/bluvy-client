import { Injectable, inject } from '@angular/core';
import { MlsMessageCryptoService as CoreMlsMessageCryptoService } from './bluvy-crypto';
import { MlsStateStorageService } from './mls-state-storage.service';
import { MlsCryptoContextService } from './mls-crypto-context.service';
import { MlsPendingCommitTracker } from './mls-pending-commit-tracker.service';

// Angular binding only. The code lives in bluvy-crypto, shared with the web client.

@Injectable({ providedIn: 'root' })
export class MlsMessageCryptoService extends CoreMlsMessageCryptoService {
  constructor() {
    super(inject(MlsStateStorageService), inject(MlsCryptoContextService), inject(MlsPendingCommitTracker));
  }
}
