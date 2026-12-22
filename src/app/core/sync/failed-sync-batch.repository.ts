import { Injectable } from '@angular/core';
import { FailedSyncBatchRepository as CoreFailedSyncBatchRepository } from '../mls/bluvy-crypto';

// Angular binding only. The code lives in bluvy-crypto, shared with the web client.

@Injectable({ providedIn: 'root' })
export class FailedSyncBatchRepository extends CoreFailedSyncBatchRepository {}
