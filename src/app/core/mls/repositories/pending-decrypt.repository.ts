import { Injectable } from '@angular/core';
import { WebKeyStore }    from '../../conversation/cache/web-key-store';
import { PendingDecryptRepository as CorePendingDecryptRepository } from '../bluvy-crypto';

// Angular binding only. The code lives in bluvy-crypto, shared with the web client.
export type {
  PendingDecryptEntry,
} from '../bluvy-crypto';

@Injectable({ providedIn: 'root' })
export class PendingDecryptRepository extends CorePendingDecryptRepository {
  constructor() {
    super(did => new WebKeyStore(did));
  }
}
