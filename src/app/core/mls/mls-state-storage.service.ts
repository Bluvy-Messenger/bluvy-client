import { Injectable } from '@angular/core';
import { MlsStateStorageService as CoreMlsStateStorageService } from './bluvy-crypto';

// Angular binding only. The code lives in bluvy-crypto, shared with the web client.

@Injectable({ providedIn: 'root' })
export class MlsStateStorageService extends CoreMlsStateStorageService {}
