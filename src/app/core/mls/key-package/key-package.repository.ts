import { Injectable, inject } from '@angular/core';
import { KeyPackageRepository as CoreKeyPackageRepository } from '../bluvy-crypto';
import { ApiClientService } from '../../infrastructure/api-client.service';

// Angular binding only. The code lives in bluvy-crypto, shared with the web client.

@Injectable({ providedIn: 'root' })
export class KeyPackageRepository extends CoreKeyPackageRepository {
  constructor() {
    super(
      inject(ApiClientService),
    );
  }
}
