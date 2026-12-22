import { Injectable, inject, NgZone } from '@angular/core';
import { MlsWatchdogService as CoreMlsWatchdogService } from '../bluvy-crypto';

// Angular binding only. The code lives in bluvy-crypto, shared with the web client.
export type {
  MlsStuckStateEvent,
} from '../bluvy-crypto';

@Injectable({ providedIn: 'root' })
export class MlsWatchdogService extends CoreMlsWatchdogService {
  constructor() {
    const ngZone = inject(NgZone);
    super(start => ngZone.runOutsideAngular(start));
  }
}
