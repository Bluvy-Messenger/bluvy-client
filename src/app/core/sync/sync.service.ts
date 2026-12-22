import { Injectable, inject } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { SyncService as CoreSyncService } from '../mls/bluvy-crypto';
import { SyncRepository } from './sync.repository';
import { FailedSyncBatchRepository } from './failed-sync-batch.repository';
import { KeyPackageService } from '../mls/key-package/key-package.service';
import { ConversationsService } from '../conversation/conversations.service';
import { MessageCacheService } from '../conversation/message-cache.service';
import { MlsCoordinatorService } from '../mls/coordinator/mls-coordinator.service';
import { MlsBackupRegistry } from '../mls/mls-backup-registry.service';
import { SecureLocalStorageService } from '../secure-local-storage/secure-local-storage.service';

// Angular binding only. The code lives in bluvy-crypto, shared with the web client.

function onNativeAppPaused(callback: () => void): () => void {
  if (!Capacitor.isNativePlatform()) return () => {};
  const handle = App.addListener('appStateChange', ({ isActive }) => {
    if (!isActive) callback();
  });
  return () => void handle.then(h => h.remove());
}

@Injectable({ providedIn: 'root' })
export class SyncService extends CoreSyncService {
  constructor() {
    super(
      inject(SyncRepository),
      inject(FailedSyncBatchRepository),
      inject(KeyPackageService),
      inject(ConversationsService),
      inject(MessageCacheService),
      inject(MlsCoordinatorService),
      inject(MlsBackupRegistry),
      inject(SecureLocalStorageService),
      onNativeAppPaused,
    );
  }
}
