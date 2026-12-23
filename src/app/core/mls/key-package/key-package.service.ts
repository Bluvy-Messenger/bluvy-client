import { Injectable, inject } from '@angular/core';
import { KeyPackageService as CoreKeyPackageService } from '../bluvy-crypto';
import { KeyPackageRepository } from './key-package.repository';
import { MlsCryptoContextService } from '../mls-crypto-context.service';
import { MlsStateStorageService } from '../mls-state-storage.service';

// Angular binding. The rest lives in bluvy-crypto, shared with the web client.
export type {
  KeyPackageCountResponse,
  KeyPackagePoolStatus,
} from '../bluvy-crypto';

@Injectable({ providedIn: 'root' })
export class KeyPackageService extends CoreKeyPackageService {
  constructor() {
    super(
      inject(KeyPackageRepository),
      inject(MlsCryptoContextService),
      // Nothing to add: each device's own key is signed by the account's.
      { signPayload: async () => undefined },
      inject(MlsStateStorageService),
    );
  }
}
