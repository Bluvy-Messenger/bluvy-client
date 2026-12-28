import { Injectable, computed, inject, signal, Injector } from '@angular/core';
import { Router } from '@angular/router';
import { Preferences } from '@capacitor/preferences';
import { environment } from '../../../environments/environment';
import { OAuthService } from './oauth.service';
import { DeviceIdentityService } from '../device/device-identity.service';
import type { DeviceInfo } from '../device/device.types';
import { MlsCoordinatorBase } from '../mls/coordinator/mls-coordinator.base';
import { MlsStateStorageService } from '../mls/mls-state-storage.service';
import { PendingDecryptRepository } from '../mls/repositories/pending-decrypt.repository';
import { KeyPackageService } from '../mls/key-package/key-package.service';
import { DeviceProvisioningService } from '../device/device-provisioning.service';
import { SocketService } from '../infrastructure/socket.service';
import { SyncService } from '../sync/sync.service';
import { AppLockService } from '../app-lock/app-lock.service';
import { AccountIdentityService } from '../identity/account-identity.service';
import { OutboxRepository } from '../conversation/outbox.repository';
import { ContactsService } from '../contact/contacts.service';
import { AuthRepository } from './auth.repository';
import type { UserProfile, AuthSessionResponse } from './auth.types';
import { ApiClientService } from '../infrastructure/api-client.service';
import { TokenRepository } from '../infrastructure/token.repository';
import { deleteDatabase } from '../infrastructure/delete-database.util';
import { SecureLocalStorageService } from '../secure-local-storage/secure-local-storage.service';
import { MessageCacheService } from '../conversation/message-cache.service';
import { NotificationService } from '../notification/notification.service';
import { PushNotificationService } from '../notification/push-notification.service';
import { AccountBadgeService } from '../notification/account-badge.service';
import { EmbedPreferencesService } from '../embed/embed-preferences.service';
import { AppPreferencesSyncService } from '../services/app-preferences-sync.service';
import { ReceiptsService } from '../receipts/receipts.service';
import { PresenceService } from '../presence/presence.service';
import { BskyPostRepository } from '../bsky-post/bsky-post.repository';
import { LinkPreviewService } from '../link-preview/link-preview.service';
import { NotesService } from '../notes/notes.service';
import { NotesLocalStoreService } from '../notes/notes-local-store.service';
import { ROUTES } from '../routes';

export type { UserProfile } from './auth.types';

const ERASE_TIMEOUT_MS = 10_000;

export interface StoredAccount {
  did: string;
  handle: string;
  displayName?: string | null;
  avatarUrl?: string | null;
}

const STORAGE_VERSION_KEY = 'storage.version';
const STORAGE_VERSION     = '2';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private router          = inject(Router);
  private oauthSvc        = inject(OAuthService);
  private deviceSvc       = inject(DeviceIdentityService);
  private coordinator     = inject(MlsCoordinatorBase);
  private mlsStateStorage = inject(MlsStateStorageService);
  private pendingDecrypt  = inject(PendingDecryptRepository);
  private kpSvc           = inject(KeyPackageService);
  private provisionSvc    = inject(DeviceProvisioningService);
  private socketSvc       = inject(SocketService);
  private syncSvc         = inject(SyncService);
  private identitySvc     = inject(AccountIdentityService);
  private outbox          = inject(OutboxRepository);
  private contactsSvc     = inject(ContactsService);
  private authRepo        = inject(AuthRepository);
  private apiClient       = inject(ApiClientService);
  private tokenRepo       = inject(TokenRepository);
  private secureStorage   = inject(SecureLocalStorageService);
  private msgCache        = inject(MessageCacheService);
  private embedPrefsSvc   = inject(EmbedPreferencesService);
  private injector        = inject(Injector);
  private lockSvc         = inject(AppLockService);
  // Lazy-resolved to break circular dependency (NotificationService / AppPreferencesSyncService -> AuthService)
  private get notifSvc(): NotificationService         { return this.injector.get(NotificationService); }
  private get appPrefsSyncSvc(): AppPreferencesSyncService { return this.injector.get(AppPreferencesSyncService); }
  private get pushSvc():  PushNotificationService { return this.injector.get(PushNotificationService); }
  private get badgeSvc(): AccountBadgeService     { return this.injector.get(AccountBadgeService); }
  private get receiptsSvc(): ReceiptsService       { return this.injector.get(ReceiptsService); }
  private get presenceSvc(): PresenceService       { return this.injector.get(PresenceService); }
  private get bskyPostRepo(): BskyPostRepository   { return this.injector.get(BskyPostRepository); }
  private get linkPreviewSvc(): LinkPreviewService { return this.injector.get(LinkPreviewService); }
  private get notesSvc(): NotesService             { return this.injector.get(NotesService); }
  private get notesLocalStore(): NotesLocalStoreService { return this.injector.get(NotesLocalStoreService); }

  readonly currentUser     = signal<UserProfile | null>(null);
  readonly currentDevice   = signal<DeviceInfo | null>(null);
  readonly isAuthenticated = signal<boolean>(false);

  /** The page that must open this account's keys on this device before anything else. */
  readonly passphrasePage = signal<string | null>(null);
  /** Signed in, and known whether the passphrase is needed. */
  readonly isOpen = computed(() => this.isAuthenticated() && (this.identitySvc.current() !== null || this.passphrasePage() !== null));

  private _syncListenersBound = false;

  constructor() {
    // Where versions before the sign-in through the site kept the Bluesky tokens.
    void deleteDatabase('@atproto-oauth-client').catch(err => console.warn('[AuthService] old Bluesky tokens not erased:', err));
    this.apiClient.sessionEnded$.subscribe(({ did, deviceRevoked }) => void this.onSessionEnded(did, deviceRevoked));
  }

  // In-flight restoreSession(), shared across concurrent callers, keyed by
  // the active DID at call time (forensic audit finding F9). Without this,
  // rootGuard/authGuard (or a notification-driven navigation racing the
  // router's own default initial navigation on cold start) can each
  // independently call restoreSession(), duplicating the HTTP session
  // fetch + MLS bootstrap + socket connect + sync init pipeline at the
  // worst possible time (right after app cold start). Keying by DID (rather
  // than a single shared field) matters specifically for switchAccount():
  // it sets the new active DID, then calls restoreSession() -- an unkeyed
  // single field would hand that caller a still-in-flight restore for the
  // PREVIOUS account instead of starting a fresh one for the new DID.
  private restoreSessionPromises = new Map<string, Promise<boolean>>();
  private refreshSecondaryPromises = new Map<string, Promise<string | null>>();

  // Retries a critical MLS bootstrap step with backoff before giving up.
  // Used so login/session-restore only proceed once the MLS connection is
  // actually confirmed, instead of silently continuing on a swallowed error.
  private async retryMlsBootstrap<T>(label: string, fn: () => Promise<T>): Promise<T> {
    const delays = [500, 1500, 3000]; // ms between attempts — 4 tries total
    for (let attempt = 0; ; attempt++) {
      try {
        return await fn();
      } catch (err) {
        if (attempt >= delays.length) throw err;
        if (!environment.production) console.error(`[AuthService] ${label} failed (attempt ${attempt + 1}), retrying`, err);
        await new Promise(r => setTimeout(r, delays[attempt]));
      }
    }
  }

  // Binds sync navigation once. The guards send to passphrasePage(); only an
  // account already in use has to be taken there.
  private bindSyncListeners(): void {
    if (this._syncListenersBound) return;
    this._syncListenersBound = true;
    this.syncSvc.setupRequired$.subscribe(() => this.passphrasePage.set(ROUTES.setupSync));
    this.syncSvc.pinRequired$.subscribe(() => {
      this.passphrasePage.set(ROUTES.pinUnlock);
      if (this.identitySvc.current()) void this.router.navigate([ROUTES.pinUnlock]);
    });
  }

  /** Once the account key is open: nothing touches the encrypted groups before. */
  private async activate(): Promise<void> {
    const user = this.currentUser(), device = this.currentDevice();
    if (!user || !device) throw new Error('Not authenticated');
    await this.identitySvc.publish();
    await this.kpSvc.ensureKeyPackagePool(user.did, device.id);
    this.passphrasePage.set(null);
    this.socketSvc.connect();

    // Fire-and-forget: catches up any conversation that fell behind.
    void this.provisionSvc.proactiveCatchUpSweep(user, device)
      .catch(err => { if (!environment.production) console.error('[AuthService] proactiveCatchUpSweep failed', err); });
    void this.provisionSvc.checkAndProvisionOnConnect(user, device)
      .catch(err => { if (!environment.production) console.error('[AuthService] checkAndProvisionOnConnect failed', err); });
  }

  /** From the passphrase pages, once it was chosen or entered. */
  async enter(): Promise<void> {
    await this.activate();
    await this.goHome();
  }

  private async goHome(): Promise<void> {
    await this.router.navigate([this.passphrasePage()
      ?? (await this.pushSvc.shouldPromptForPermission() ? ROUTES.notificationsSetup : ROUTES.conversations)]);
  }

  // ── Multi-Account Management ───────────────────────────────────────────────

  async getStoredAccounts(): Promise<StoredAccount[]> {
    const { value } = await Preferences.get({ key: 'auth.accounts' });
    if (!value) return [];
    try {
      return JSON.parse(value) as StoredAccount[];
    } catch {
      return [];
    }
  }

  async saveStoredAccounts(accounts: StoredAccount[]): Promise<void> {
    await Preferences.set({ key: 'auth.accounts', value: JSON.stringify(accounts) });
  }

  async addOrUpdateAccount(account: StoredAccount): Promise<void> {
    const accounts = await this.getStoredAccounts();
    const index = accounts.findIndex(a => a.did === account.did);
    if (index >= 0) {
      accounts[index] = account;
    } else {
      accounts.push(account);
    }
    await this.saveStoredAccounts(accounts);
  }

  async removeAccount(did: string): Promise<void> {
    let accounts = await this.getStoredAccounts();
    accounts = accounts.filter(a => a.did !== did);
    await this.saveStoredAccounts(accounts);
  }

  async switchAccount(did: string): Promise<boolean> {
    console.log('[AuthService] switchAccount starting for DID:', did);
    
    // 1-2. Disconnect current socket, clear in-memory active states + close any visible notification toast
    await this.leaveCurrentAccount();
    this.badgeSvc.clearBadge(did); // Clear the unread badge for the account we're switching TO
    await this.pushSvc.onAccountSwitch();
    
    // 3. Set the active DID
    await this.tokenRepo.setActiveDid(did);
    
    // 4. Try to restore session for the new active DID
    const success = await this.restoreSession();
    
    if (success) {
      await this.router.navigate([this.passphrasePage() ?? ROUTES.conversations]);
      return true;
    } else {
      console.error('[AuthService] switchAccount: restoreSession failed for DID:', did);
      await this.removeAccount(did);
      
      const accounts = await this.getStoredAccounts();
      if (accounts.length > 0) {
        return this.switchAccount(accounts[0].did);
      } else {
        await this.tokenRepo.setActiveDid(null);
        this.currentUser.set(null);
        this.currentDevice.set(null);
        this.isAuthenticated.set(false);
        await this.router.navigate([ROUTES.login]);
        return false;
      }
    }
  }

  async prepareForAddAccount(): Promise<void> {
    sessionStorage.setItem('add_account_mode', 'true');
    this.currentUser.set(null);
    this.currentDevice.set(null);
    this.isAuthenticated.set(false);
    this.socketSvc.disconnect();
    await this.router.navigate([ROUTES.login]);
  }

  // ── Session Lifecycle ──────────────────────────────────────────────────────

  /** Back from the site with its code. */
  async completeSignIn(code: string): Promise<void> {
    await this.formerVersionErased();
    const tokens = await this.oauthSvc.exchange(code);
    const { user } = await this.authRepo.getSession(tokens.accessToken);
    const local  = await this.deviceSvc.getOrCreate(user.did);
    // A new id when the one asked for was revoked.
    const device = await this.authRepo.registerDevice(tokens.accessToken, local);
    if (device.id !== local.id) {
      await this.clearSessionForDid(user.did);
      await this.deviceSvc.persist(user.did, device.id);
    }

    // Signed in again to an account that is already here: its older session is of no use.
    const previous = await this.tokenRepo.getRefreshToken(user.did);
    if (previous) {
      await this.authRepo.refresh(previous)
        .then(old => this.authRepo.logout(false, old.accessToken))
        .catch(() => {});
    }

    await this.leaveCurrentAccount();
    this.isAuthenticated.set(false);

    await this.tokenRepo.setActiveDid(user.did);
    await this.tokenRepo.setAccessToken(tokens.accessToken, user.did);
    await this.tokenRepo.setRefreshToken(tokens.refreshToken, user.did);
    sessionStorage.removeItem('add_account_mode');
    this.apiClient.pdsAccessLost.set(false);

    if (!await this.restoreSession()) throw new Error('The session could not be opened');

    // This account needs its own push-token row.
    void this.pushSvc.onAccountSwitch();

    await this.goHome();
  }

  private async leaveCurrentAccount(): Promise<void> {
    this.socketSvc.disconnect();
    // Still opening, or its keys are: they must not end up in the next account.
    await Promise.allSettled([...this.restoreSessionPromises.values(), this.syncSvc.keyWork]);
    this.socketSvc.disconnect();
    this.syncSvc.reset();
    this.identitySvc.prepare(null);
    this.passphrasePage.set(null);
    this.contactsSvc.reset();
    this.clearAllSingletonCaches();
    this.notifSvc.onAccountSwitch();
  }

  private async onSessionEnded(did: string | null, deviceRevoked: boolean): Promise<void> {
    await this.leaveCurrentAccount();
    if (did) {
      await this.tokenRepo.clearTokens(did);
      if (deviceRevoked) await this.eraseAccount(did);
    }
    // Signing out may have gone on to another account.
    if (did !== await this.tokenRepo.getActiveDid()) return;
    this.currentUser.set(null);
    this.currentDevice.set(null);
    this.isAuthenticated.set(false);
    await this.router.navigate([ROUTES.login]);
  }

  /** @returns whether nothing of it is left on this device */
  private async eraseAccount(did: string): Promise<boolean> {
    const erased = await this.clearSessionForDid(did);
    await this.removeAccount(did);
    // The next person may not be this one. Another account still here stays behind the lock.
    if (!(await this.getStoredAccounts()).length) this.lockSvc.turnOff();
    return erased;
  }

  private clearAllSingletonCaches(): void {
    try {
      this.coordinator.clear();
      this.receiptsSvc.clear();
      this.presenceSvc.clear();
      this.bskyPostRepo.clear();
      this.linkPreviewSvc.clear();
      this.notesSvc.reset();
    } catch (err) {
      console.warn('[AuthService] failed to clear singleton caches:', err);
    }
  }

  async logout(): Promise<void> {
    const did = this.currentUser()?.did ?? null;
    await this.leaveCurrentAccount();
    if (did) {
      await this.refreshTokens(); // valid for the sign-out below, and no other refresh under way
      const accessToken = await this.tokenRepo.getAccessToken(did);
      await this.tokenRepo.clearTokens(did);
      const erased = await this.eraseAccount(did);
      // The server takes the device out of the encrypted groups only when told that its keys are gone.
      if (accessToken) await this.authRepo.logout(erased, accessToken).catch(err => console.warn('[AuthService] sign-out not received by the server:', err));
    }

    // Check if there are other logged-in accounts
    const accounts = await this.getStoredAccounts();
    if (accounts.length > 0) {
      await this.switchAccount(accounts[0].did);
    } else {
      await this.tokenRepo.setActiveDid(null);
      this.currentUser.set(null);
      this.currentDevice.set(null);
      this.isAuthenticated.set(false);
      await this.router.navigate([ROUTES.login]);
    }
  }

  async restoreSession(): Promise<boolean> {
    // Read the active DID synchronously off setActiveDid()'s own in-memory
    // cache (TokenRepository), not a fresh Preferences round trip -- so a
    // call made right after switchAccount() sets the new DID is guaranteed
    // to key against that new DID, not race a stale read.
    const key = (await this.tokenRepo.getActiveDid()) ?? '__no_active_did__';

    const existing = this.restoreSessionPromises.get(key);
    if (existing) return existing;

    const promise = this.doRestoreSession().finally(() => {
      if (this.restoreSessionPromises.get(key) === promise) {
        this.restoreSessionPromises.delete(key);
      }
    });
    this.restoreSessionPromises.set(key, promise);
    return promise;
  }

  private async doRestoreSession(): Promise<boolean> {
    if (sessionStorage.getItem('add_account_mode') === 'true') {
      return false;
    }
    await this.formerVersionErased();
    const activeDid = await this.tokenRepo.getActiveDid();
    const token = await this.tokenRepo.getAccessToken(activeDid || undefined);
    if (!token) return false;

    let session: AuthSessionResponse;
    try {
      session = await this.authRepo.getSession();
    } catch {
      return false;
    }

    const sessionDevice: DeviceInfo = {
      id:       session.device.id,
      name:     session.device.name,
      platform: session.device.platform,
    };

    // Reconcile the locally stored deviceId with the server's session device
    // -- restoreSession() never wrote to Preferences before, so a stale local
    // id (e.g. left over from before this device was revoked and re-logged
    // in) would otherwise persist forever and get resent on the next fresh
    // login. See loginWithOAuthSession's identical reconciliation above.
    //
    // Must never throw: restoreSession() runs on every guard-protected
    // navigation (including a plain page refresh) and its callers
    // (auth.guard.ts / root.guard.ts) await it with no try/catch, expecting
    // only true/false. A corrupt/unreadable local device-identity record
    // (validateStoredDeviceIdentity throwing on an unexpected shape) used to
    // only affect fresh logins; reading it here too means it must fail soft.
    try {
      const localDevice = await this.deviceSvc.get(session.user.did);
      if (!localDevice || localDevice.id !== session.device.id) {
        await this.deviceSvc.persist(session.user.did, session.device.id);
      }
    } catch (err) {
      console.warn('[AuthService] restoreSession: device identity reconciliation failed, continuing', err);
    }

    this.currentUser.set(session.user);
    this.currentDevice.set(sessionDevice);
    this.isAuthenticated.set(true);

    // Save/update account in the list
    await this.addOrUpdateAccount({
      did: session.user.did,
      handle: session.user.handle,
      displayName: session.user.displayName,
      avatarUrl: session.user.avatarUrl,
    });

    try {
      await this.retryMlsBootstrap('restoreSession: initializeForSession', () =>
        this.coordinator.initializeForSession(session.user, sessionDevice));
      this.identitySvc.prepare(session.user.did);
      this.bindSyncListeners();
      await this.retryMlsBootstrap('restoreSession: sync initialize', async () => {
        await this.syncSvc.initialize(session.user.did, session.device.id, session.user, sessionDevice);
        if (!this.isOpen()) throw new Error('Backups could not be reached');
      });
      if (this.identitySvc.current()) await this.retryMlsBootstrap('restoreSession: activate', () => this.activate());
    } catch (err) {
      if (!environment.production) console.error('[AuthService] restoreSession: MLS bootstrap failed after retries', err);
      this.currentUser.set(null);
      this.currentDevice.set(null);
      this.isAuthenticated.set(false);
      return false;
    }

    await this.embedPrefsSvc.bootstrap();
    void this.embedPrefsSvc.refreshFromPds()
      .catch(err => { if (!environment.production) console.error('[AuthService] restoreSession: embed preferences refresh failed', err); });
    void this.appPrefsSyncSvc.bootstrap()
      .catch(err => { if (!environment.production) console.error('[AuthService] restoreSession: app preferences sync failed', err); });

    return true;
  }

  private formerVersionErased = (): Promise<void> => {
    const erased = this.eraseFormerVersion();
    this.formerVersionErased = () => erased;
    return erased;
  };

  /**
   * Versions before the passphrase left keys and messages of another server,
   * under a device id that is used again on Android. Notes stay: NotesService
   * encrypts them again with the new key.
   */
  private async eraseFormerVersion(): Promise<void> {
    if ((await Preferences.get({ key: STORAGE_VERSION_KEY })).value === STORAGE_VERSION) return;
    const { keys } = await Preferences.keys();
    const dids = new Set(keys.flatMap(key => /^(?:device\.identity|device\.id|auth\.accessToken)\.(did:.+)$/.exec(key)?.[1] ?? []));
    for (const did of dids) {
      if (!await this.clearSessionForDid(did, { keepNotes: true })) console.warn('[AuthService] former version not fully erased for', did);
      await this.deviceSvc.clear(did);
    }
    await Promise.all(keys.filter(key => /^(auth\.(activeDid|accounts|accessToken|refreshToken)|device\.id\.)/.test(key)).map(key => Preferences.remove({ key })));
    await this.tokenRepo.setActiveDid(null);
    for (const key of Object.keys(localStorage).filter(key => /^(muted_conv|blocked_contact|history_cleared|bluvy_contacts)_/.test(key))) localStorage.removeItem(key);
    await Preferences.set({ key: STORAGE_VERSION_KEY, value: STORAGE_VERSION });
  }

  /** @returns false when something could not be erased, or not in time: another tab may hold it */
  async clearSessionForDid(did: string, { keepNotes = false } = {}): Promise<boolean> {
    const device = await this.deviceSvc.get(did).catch(() => undefined);
    const wipes = Promise.allSettled([
      this.secureStorage.clearMbk(did),
      this.identitySvc.clear(did),
      this.msgCache.clearAllForUser(did),
      this.outbox.clearAllForUser(did),
      ...(keepNotes ? [] : [this.notesLocalStore.clearAll(did)]),
      // Both are scoped by device id. Undefined: it could not be read, so nor can they be found.
      ...(device ? [
        this.pendingDecrypt.clearAllForUser(did, device.id),
        this.mlsStateStorage.clearForScope(`mls:${did}:${device.id}`),
      ] : []),
    ]).then(results => {
      const failures = results.filter(result => result.status === 'rejected');
      for (const { reason } of failures) console.error('[AuthService] something could not be erased:', reason);
      return failures.length === 0 && device !== undefined;
    });
    return Promise.race([wipes, new Promise<boolean>(resolve => setTimeout(() => resolve(false), ERASE_TIMEOUT_MS))]);
  }

  /**
   * Refreshes the access token for an arbitrary, possibly-inactive account,
   * scoped by did — unlike refreshTokens()/scheduleProactiveRefresh(), which
   * only ever track the currently active account. Used by services that act
   * on behalf of every linked account regardless of which one is selected
   * (AccountBadgeService, PushNotificationService): their calls use
   * `skipAuth: true` with a manually-attached per-account token, which
   * deliberately bypasses ApiClientService's own refresh-on-401 handling
   * (that logic only knows how to refresh the active account). Without this,
   * an inactive account's token simply stops working, silently, forever,
   * once it expires.
   */
  async refreshTokensForDid(did: string): Promise<string | null> {
    // Nothing stops `did` here from being the CURRENTLY ACTIVE account --
    // PushNotificationService/AccountBadgeService iterate "every linked
    // account" without excluding it. If it is, route through the same
    // shared refresh (ApiClientService.ensureRefresh(), via refreshTokens()
    // above) instead of making an independent, undeduped /auth/refresh call:
    // this method used to do its own thing entirely, so it could still race
    // the unified path with the same one-time-use-token problem those fixes
    // were for -- observed in production as 401s persisting even after that
    // unification, traced to this call site.
    const activeDid = await this.tokenRepo.getActiveDid();
    if (did === activeDid) {
      const refreshed = await this.refreshTokens();
      return refreshed ? this.tokenRepo.getAccessToken(did) : null;
    }

    const existing = this.refreshSecondaryPromises.get(did);
    if (existing) return existing;

    const promise = (async () => {
      const refreshToken = await this.tokenRepo.getRefreshToken(did);
      if (!refreshToken) return null;

      try {
        const tokens = await this.authRepo.refresh(refreshToken);
        await this.tokenRepo.setAccessToken(tokens.accessToken, did);
        await this.tokenRepo.setRefreshToken(tokens.refreshToken, did);
        return tokens.accessToken;
      } catch (err) {
        if (ApiClientService.errorCode(err) === 'DEVICE_REVOKED') {
          await this.tokenRepo.clearTokens(did);
          await this.eraseAccount(did);
        }
        return null;
      }
    })().finally(() => {
      this.refreshSecondaryPromises.delete(did);
    });

    this.refreshSecondaryPromises.set(did, promise);
    return promise;
  }

  refreshTokens(): Promise<boolean> {
    return this.apiClient.ensureRefresh();
  }
}
