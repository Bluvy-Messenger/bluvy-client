import { Injectable } from '@angular/core';
import { MlsPendingCommitTracker as CoreMlsPendingCommitTracker } from './bluvy-crypto';

// Angular binding only. The code lives in bluvy-crypto, shared with the web client.

@Injectable({ providedIn: 'root' })
export class MlsPendingCommitTracker extends CoreMlsPendingCommitTracker {}
