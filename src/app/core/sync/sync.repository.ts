import { Injectable, inject } from '@angular/core';
import { SyncRepository as CoreSyncRepository } from '../mls/bluvy-crypto';
import { ApiClientService } from '../infrastructure/api-client.service';

// Angular binding only. The code lives in bluvy-crypto, shared with the web client.
export type {
  SyncDataIdsPage,
  SyncDataPage,
} from '../mls/bluvy-crypto';

@Injectable({ providedIn: 'root' })
export class SyncRepository extends CoreSyncRepository {
  constructor() {
    super(
      inject(ApiClientService),
    );
  }
}
