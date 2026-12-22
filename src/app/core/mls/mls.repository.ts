import { Injectable, inject } from '@angular/core';
import { MlsRepository as CoreMlsRepository } from './bluvy-crypto';
import { ApiClientService } from '../infrastructure/api-client.service';

// Angular binding only. The code lives in bluvy-crypto, shared with the web client.

@Injectable({ providedIn: 'root' })
export class MlsRepository extends CoreMlsRepository {
  constructor() {
    super(inject(ApiClientService));
  }
}
