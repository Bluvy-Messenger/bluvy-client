import { Injectable, inject } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { SyncService as CoreSyncService, type MessageCachePort } from '../mls/bluvy-crypto';
import { AccountIdentityService } from '../identity/account-identity.service';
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

// Copied from an older conversation, where they are already saved under their own id.
// The backups skip what is marked unreadable.
function withoutCopies(cache: MessageCacheService): MessageCachePort {
  const getMessagesPage: MessageCachePort['getMessagesPage'] = async (conversationId, after, limit) =>
    (await cache.getMessagesPage(conversationId, after, limit)).map(m => m.id.startsWith('spliced:') ? { ...m, undecryptable: true } : m);
  return new Proxy(cache, {
    get(target, name) {
      if (name === 'getMessagesPage') return getMessagesPage;
      const value: unknown = Reflect.get(target, name);
      return typeof value === 'function' ? value.bind(target) : value; // one state, shared with the rest of the app
    },
  });
}

@Injectable({ providedIn: 'root' })
export class SyncService extends CoreSyncService {
  constructor() {
    const identity = inject(AccountIdentityService);
    super(
      inject(SyncRepository),
      inject(FailedSyncBatchRepository),
      inject(KeyPackageService),
      inject(ConversationsService),
      withoutCopies(inject(MessageCacheService)),
      inject(MlsCoordinatorService),
      inject(MlsBackupRegistry),
      inject(SecureLocalStorageService),
      onNativeAppPaused,
      secretKey => identity.open(secretKey),
    );
  }

  /** Settles when no key is being created or opened: the account must not change before. */
  keyWork: Promise<unknown> = Promise.resolve();

  override setupSync(passphrase: string)          { return this.track(super.setupSync(passphrase)); }
  override unlockWithPin(passphrase: string)      { return this.track(super.unlockWithPin(passphrase)); }
  override unlockWithRecoveryKey(key: string)     { return this.track(super.unlockWithRecoveryKey(key)); }
  override rotateMbk(passphrase: string)          { return this.track(super.rotateMbk(passphrase)); }

  private track<T>(work: Promise<T>): Promise<T> {
    this.keyWork = work.catch(() => {});
    return work;
  }
}
