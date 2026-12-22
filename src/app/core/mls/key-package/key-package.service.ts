import { Injectable, inject } from '@angular/core';
import { KeyPackageService as CoreKeyPackageService } from '../bluvy-crypto';
import { environment } from '../../../../environments/environment';
import { KeyPackageRepository } from './key-package.repository';
import { MlsCryptoContextService } from '../mls-crypto-context.service';
import { DidSignerService } from '../../auth/did-signer.service';
import { MlsStateStorageService } from '../mls-state-storage.service';
import { OAuthService } from '../../auth/oauth.service';
import { BadgeVisibilityCacheRepository } from '../../badge/badge-visibility-cache.repository';
import { DeclarationVerificationCacheRepository } from '../../badge/declaration-verification-cache.repository';
import { AtprotoRepoService, BLUVY_MESSAGE_URL } from '../../auth/atproto-repo.service';
import { DEFAULT_BADGE_VISIBILITY } from '../../badge/badge-visibility.types';

// Angular binding, plus the declaration kept on the user's PDS. The rest lives in
// bluvy-crypto, shared with the web client.
export type {
  KeyPackageCountResponse,
  KeyPackagePoolStatus,
} from '../bluvy-crypto';

// How often syncDeclaration() is allowed to actually read the declaration
// back from the PDS to verify it hasn't drifted (wrong URL, stale
// visibility, etc.) when the local device key hasn't changed. Keeps launch
// time free of an unconditional network round trip on every app open.
const DECLARATION_VERIFY_INTERVAL_MS = 60 * 60 * 1000; // 1h

@Injectable({ providedIn: 'root' })
export class KeyPackageService extends CoreKeyPackageService {
  private readonly atprotoRepo = inject(AtprotoRepoService);
  private readonly oauth = inject(OAuthService);
  private readonly badgeCache = inject(BadgeVisibilityCacheRepository);
  private readonly verifyCache = inject(DeclarationVerificationCacheRepository);

  constructor() {
    super(
      inject(KeyPackageRepository),
      inject(MlsCryptoContextService),
      inject(DidSignerService),
      inject(MlsStateStorageService),
    );
  }

  /**
   * Keeps com.bluvy.declaration in sync with this device's current MLS key
   * and the user's saved badge-visibility preference. Called at every app
   * launch / session restore (see AuthService), so it's split into two
   * cheap-by-default checks rather than one unconditional network call:
   *
   *  1. Local key-hash comparison (sessionStorage) -- catches key rotation
   *     within this session and publishes unconditionally when it fires,
   *     since we already know the record must change.
   *  2. Throttled PDS verification (DeclarationVerificationCacheRepository,
   *     persisted across relaunches) -- actually reads the live record back
   *     at most once per hour and republishes if it has drifted from what
   *     it should be (wrong URL -- e.g. a stale dev-origin messageMeUrl
   *     published before a prod release -- or a stale showButtonTo). This
   *     is what guarantees the published URL is eventually always correct
   *     even if step 1 never fires (key unchanged) or a previous publish
   *     wrote a bad value.
   */
  override async syncDeclaration(userDid: string, deviceId: string): Promise<void> {
    const log = (...args: unknown[]) => {
      if (!environment.production) console.log('[KeyPackageService:syncDeclaration]', ...args);
    };

    try {
      const signatureKey = await this.getCurrentSignatureKey(userDid, deviceId);
      if (!signatureKey) {
        log('skipped: no local MLS signature key yet for', userDid, deviceId);
        return;
      }

      // publishDeclaration()/getDeclaration() both silently no-op without a
      // live ATProto OAuth session (a credential separate from -- and that
      // can lag behind -- the app's own backend login session). ensureSession()
      // proactively restores it and flips OAuthService.sessionUnavailable when
      // it can't, which AppComponent watches to prompt the user to reconnect.
      const session = await this.oauth.ensureSession(userDid);
      if (!session) {
        log('skipped: no ATProto OAuth session available -- cannot read or write the declaration');
        return;
      }

      const keyCacheKey = `bluvy-published-key-${userDid}`;
      const cachedHex = sessionStorage.getItem(keyCacheKey);
      const currentHex = (Array.from(signatureKey) as number[]).map(x => x.toString(16).padStart(2, '0')).join('');
      const keyChanged = cachedHex !== currentHex;

      const showButtonTo = (await this.badgeCache.getCached(userDid)) ?? DEFAULT_BADGE_VISIBILITY;

      if (keyChanged) {
        // Key rotated -- we know the record must be rewritten, no need to
        // read it first.
        log('device key changed, publishing declaration');
        await this.atprotoRepo.publishDeclaration(signatureKey, showButtonTo);
        sessionStorage.setItem(keyCacheKey, currentHex);
        await this.verifyCache.setVerifiedNow(userDid);
        return;
      }

      const lastVerifiedAt = await this.verifyCache.getLastVerifiedAt(userDid);
      const msSinceVerified = Date.now() - lastVerifiedAt;
      if (msSinceVerified < DECLARATION_VERIFY_INTERVAL_MS) {
        log(`skipped: verified ${Math.round(msSinceVerified / 1000)}s ago, within the 1h window`);
        return;
      }

      log('verification window elapsed, reading declaration from PDS');
      const record = await this.atprotoRepo.getDeclaration();
      const isCorrect =
        !!record &&
        record.messageMe?.messageMeUrl === BLUVY_MESSAGE_URL &&
        record.messageMe?.showButtonTo === showButtonTo;

      if (!isCorrect) {
        log('declaration drifted (record:', record, ') -- republishing');
        await this.atprotoRepo.publishDeclaration(signatureKey, showButtonTo);
      } else {
        log('declaration already correct');
      }
      await this.verifyCache.setVerifiedNow(userDid);
    } catch (err) {
      if (!environment.production) console.error('[KeyPackageService] syncDeclaration failed:', err);
    }
  }
}
