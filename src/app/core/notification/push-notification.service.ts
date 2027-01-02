import { Injectable, Injector, inject, isDevMode } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { isTauri } from '@tauri-apps/api/core';
import { isPermissionGranted, requestPermission } from '@tauri-apps/plugin-notification';
import { NavController } from '@ionic/angular/standalone';
import { ApiClientService } from '../infrastructure/api-client.service';
import { TokenRepository } from '../infrastructure/token.repository';
import { AccountIdentityService } from '../identity/account-identity.service';
import { AuthService } from '../auth/auth.service';
import { ROUTES } from '../routes';
import { KeyPackageService } from '../mls/key-package/key-package.service';
import { environment } from '../../../environments/environment';

@Injectable({ providedIn: 'root' })
export class PushNotificationService {
  private readonly injector  = inject(Injector);
  private readonly apiClient = inject(ApiClientService);
  private readonly tokenRepo = inject(TokenRepository);
  private readonly authSvc   = inject(AuthService);
  private readonly navCtrl   = inject(NavController);
  private readonly kpSvc     = inject(KeyPackageService);
  private readonly identitySvc = inject(AccountIdentityService);

  async initialize(): Promise<void> {
    this.setupWebMessageListener();
    if (this.isPushEnabled()) {
      await this.ensureWebPushSubscription();
    }
  }

  // Notification taps can arrive on a cold start, racing the router's own
  // default initial navigation (both hit rootGuard/authGuard's
  // restoreSession() call — now deduped, see AuthService.restoreSession).
  // Wait for auth before navigating, then always seed the stack with the
  // conversation list underneath the opened conversation (navigateRoot +
  // navigateForward instead of a single push) so back-button behavior is
  // consistent regardless of whether the app was cold or already running.
  private async openConversationFromNotification(conversationId: string): Promise<void> {
    if (!this.authSvc.isAuthenticated()) {
      const restored = await this.authSvc.restoreSession();
      if (!restored) return;
    }
    await this.navCtrl.navigateRoot([ROUTES.conversations], { animated: false });
    await this.navCtrl.navigateForward([ROUTES.conversation(conversationId)]);
  }

  // ── Web Push (PWA) ────────────────────────────────────────────────────────

  /**
   * True only when Web Push can actually work: browser APIs present AND the
   * custom service worker is registrable (matches main.ts's
   * provideServiceWorker() enabled condition exactly — !isDevMode() &&
   * !isTauri() — otherwise navigator.serviceWorker.ready
   * below would hang forever waiting for a registration that will never
   * happen, e.g. under `ng serve`).
   */
  private isWebPushSupported(): boolean {
    return (
      !isDevMode() &&
      !isTauri() && // told by NotificationService while the app runs
      typeof window !== 'undefined' &&
      'serviceWorker' in navigator &&
      'PushManager' in window &&
      'Notification' in window
    );
  }

  /**
   * Listens for custom-service-worker.js's notificationclick handler posting
   * back which conversation was tapped (only needed when a tab is already
   * open and gets focused rather than opened fresh — see the SW file).
   */
  private setupWebMessageListener(): void {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    navigator.serviceWorker.addEventListener('message', (event) => {
      const data = event.data as { type?: string; conversationId?: string } | undefined;
      if (data?.type === 'bluvy-notification-click' && data.conversationId) {
        void this.openConversationFromNotification(data.conversationId);
      }
    });
  }

  /**
   * Ensures a PushSubscription exists for this browser and is uploaded to
   * the backend for every linked account. Safe to call repeatedly (checked
   * on every app launch, not just first subscribe) — this is also how a
   * subscription lost to a pushsubscriptionchange event (see the service
   * worker file) gets reconciled, since the SW itself has no access to an
   * auth session to re-upload it directly.
   */
  private async ensureWebPushSubscription(): Promise<void> {
    if (!this.isWebPushSupported()) return;
    if (Notification.permission !== 'granted') return;
    if (!environment.vapidPublicKey) return;

    try {
      const registration = await navigator.serviceWorker.ready;
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly:      true,
          applicationServerKey: this.urlBase64ToUint8Array(environment.vapidPublicKey),
        });
      }
      await this.uploadTokenForAllAccounts({ platform: 'webpush', subscription: subscription.toJSON() });
    } catch (err) {
      console.error('[PushNotificationService] Web Push subscription failed:', err);
    }
  }

  /** VAPID applicationServerKey must be a Uint8Array — PushManager.subscribe() doesn't accept the raw base64url string. */
  private urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
    const padding  = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64   = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const rawData  = atob(base64);
    const output   = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; i++) {
      output[i] = rawData.charCodeAt(i);
    }
    return output;
  }

  /**
   * Returns true if we should present the post-login notification permission page to the user.
   */
  async shouldPromptForPermission(): Promise<boolean> {
    if (!isTauri() && !this.isWebPushSupported()) return false;
    if (!this.isPushEnabled()) return false;
    if (localStorage.getItem('push_permission_prompted') === 'true') return false;
    if (isTauri()) return !await isPermissionGranted();
    return Notification.permission === 'default';
  }

  /**
   * Triggers the permission request dialog after user consents on the dedicated onboarding page —
   * the system's in the Tauri app, the browser's Notification permission prompt on web.
   */
  async requestPermissionsFromUser(): Promise<boolean> {
    localStorage.setItem('push_permission_prompted', 'true');

    if (isTauri()) return await requestPermission() === 'granted';

    if (!this.isWebPushSupported()) return false;
    try {
      const permission = await Notification.requestPermission();
      if (permission === 'granted') {
        await this.ensureWebPushSubscription();
        return true;
      }
    } catch (err) {
      console.error('[PushNotificationService] Failed to request web push permission:', err);
    }
    return false;
  }

  /** Mark that the user skipped or saw the permission prompt without asking system again */
  markPermissionPrompted(): void {
    localStorage.setItem('push_permission_prompted', 'true');
  }

  /**
   * Called by AuthService after every account switch.
   * Registers this browser with the backend again so that push notifications
   * are delivered to the newly active account rather than the previous one.
   */
  async onAccountSwitch(): Promise<void> {
    if (!this.isPushEnabled()) return;

    // Re-uploads the existing subscription (if any) for the newly active
    // account too — uploadTokenForAllAccounts already loops every linked
    // account.
    void this.ensureWebPushSubscription();
  }

  async setPushEnabled(enabled: boolean): Promise<void> {
    localStorage.setItem('notifications_push_enabled', String(enabled));

    if (enabled) {
      void this.requestPermissionsFromUser();
    } else if (this.isWebPushSupported()) {
      try {
        const registration = await navigator.serviceWorker.ready;
        const subscription = await registration.pushManager.getSubscription();
        if (subscription) await subscription.unsubscribe();
        await this.deleteTokenForAllAccounts();
      } catch (err) {
        console.error('[PushNotificationService] Failed to disable web push:', err);
      }
    }
  }

  isPushEnabled(): boolean {
    return localStorage.getItem('notifications_push_enabled') !== 'false';
  }

  setPushNotificationsEnabled(enabled: boolean): void {
    void this.setPushEnabled(enabled);
  }

  isPushNotificationsEnabled(): boolean {
    return this.isPushEnabled();
  }

  /**
   * Uploads the push registration (FCM/APNs token or Web Push subscription —
   * `body` is whatever POST /v1/devices/push-token expects for the current
   * platform) on behalf of every account stored on this device, not just the
   * currently active one. The registration is device-level (same value
   * regardless of which account is selected in the UI), but the backend
   * binds it per account (`deviceId` resolved from the bearer token's
   * session) — so every linked account needs its own upload to actually
   * receive pushes while it isn't the one selected in the app.
   * Best-effort per account: a missing access token for a linked account
   * simply skips it; an expired one is refreshed (scoped to that account,
   * see AuthService.refreshTokensForDid) and retried once before giving up.
   */
  private async uploadTokenForAllAccounts(body: Record<string, unknown>): Promise<void> {
    const accounts = await this.authSvc.getStoredAccounts();
    await Promise.allSettled(accounts.map(async (acc) => {
      const accessToken = await this.tokenRepo.getAccessToken(acc.did);
      if (!accessToken) return;
      await this.pushTokenRequestWithRefresh(acc.did, accessToken, (bearer) =>
        this.apiClient.post('/v1/devices/push-token', body, {
          skipAuth: true,
          headers:  { Authorization: `Bearer ${bearer}` },
        }));
    }));
  }

  /** Mirrors uploadTokenForAllAccounts: removes the token for every linked account. */
  private async deleteTokenForAllAccounts(): Promise<void> {
    const accounts = await this.authSvc.getStoredAccounts();
    await Promise.allSettled(accounts.map(async (acc) => {
      const accessToken = await this.tokenRepo.getAccessToken(acc.did);
      if (!accessToken) return;
      await this.pushTokenRequestWithRefresh(acc.did, accessToken, (bearer) =>
        this.apiClient.delete('/v1/devices/push-token', {
          skipAuth: true,
          headers:  { Authorization: `Bearer ${bearer}` },
        }));
    }));
  }

  // skipAuth + a manually-attached per-account token bypasses
  // ApiClientService's own refresh-on-401 handling (that logic only knows
  // how to refresh the currently active account) — so without this, a
  // linked-but-inactive account's expired token would make every push-token
  // upload/delete for it fail silently and permanently. Refresh that
  // specific account's token and retry once before giving up.
  private async pushTokenRequestWithRefresh(
    did:         string,
    accessToken: string,
    send:        (bearer: string) => Promise<unknown>,
  ): Promise<void> {
    try {
      await send(accessToken);
    } catch (err) {
      if (!(err instanceof HttpErrorResponse) || err.status !== 401) return;
      const refreshed = await this.authSvc.refreshTokensForDid(did);
      if (!refreshed) return;
      await send(refreshed).catch(() => {});
    }
  }
}
