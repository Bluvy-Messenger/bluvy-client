import { Injectable } from '@angular/core';
import { MlsCryptoContextService as CoreMlsCryptoContextService } from './bluvy-crypto';

// Angular binding only. The code lives in bluvy-crypto, shared with the web client.

@Injectable({ providedIn: 'root' })
export class MlsCryptoContextService extends CoreMlsCryptoContextService {}
