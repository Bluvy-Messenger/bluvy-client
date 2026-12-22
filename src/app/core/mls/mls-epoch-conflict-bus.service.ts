import { Injectable } from '@angular/core';
import { MlsEpochConflictBus as CoreMlsEpochConflictBus } from './bluvy-crypto';

// Angular binding only. The code lives in bluvy-crypto, shared with the web client.

@Injectable({ providedIn: 'root' })
export class MlsEpochConflictBus extends CoreMlsEpochConflictBus {}
