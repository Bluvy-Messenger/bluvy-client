import { Injectable } from '@angular/core';
import { MlsBackupRegistry as CoreMlsBackupRegistry } from './bluvy-crypto';

// Angular binding only. The code lives in bluvy-crypto, shared with the web client.
export type {
  MlsBackupServiceRef,
} from './bluvy-crypto';

@Injectable({ providedIn: 'root' })
export class MlsBackupRegistry extends CoreMlsBackupRegistry {}
