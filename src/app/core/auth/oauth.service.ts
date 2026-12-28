import { Injectable, inject } from '@angular/core';
import { AlertController } from '@ionic/angular/standalone';
import { TranslateService } from '@ngx-translate/core';
import { Capacitor } from '@capacitor/core';
import { isTauri } from '@tauri-apps/api/core';
import { openUrl } from '@tauri-apps/plugin-opener';
import { platform } from '@tauri-apps/plugin-os';
import { Browser } from '@capacitor/browser';
import { Preferences } from '@capacitor/preferences';
import { environment } from '../../../environments/environment';
import { AuthRepository } from './auth.repository';
import type { AppTokens } from './auth.types';

const VERIFIER_KEY = 'auth.signIn.verifier';

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}

/** Six digits that the site asks for, computed there in the same way (AppSignIn.php). */
export async function confirmationCode(challenge: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(challenge));
  return String(new DataView(digest).getUint32(0) % 1_000_000).padStart(6, '0');
}

/**
 * Sign-in happens on the site, in the system browser. It comes back through
 * an App Link with a code that is good once, and only with the secret kept
 * here (PKCE): another app that caught the link could not use it. The Tauri
 * app's link can be opened by any app, which could also start a sign-in of its
 * own: the site asks for the code shown here. Not on Android with the real
 * site, whose https link opens only the app signed with our key.
 */
@Injectable({ providedIn: 'root' })
export class OAuthService {
  private readonly authRepo  = inject(AuthRepository);
  private readonly alertCtrl = inject(AlertController);
  private readonly i18n      = inject(TranslateService);
  private codeAlert?: HTMLIonAlertElement;

  /** @param handle fills the username in on the site */
  async signIn(handle?: string): Promise<void> {
    const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
    // Not in memory only: Android may kill the app while the browser is open.
    await Preferences.set({ key: VERIFIER_KEY, value: verifier });
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    const isAndroid = isTauri() && platform() === 'android';
    const isVerified = isAndroid && environment.webUrl.startsWith('https:');
    const challenge = base64url(new Uint8Array(digest));
    const query = new URLSearchParams({ challenge, ...(handle ? { handle } : {}), ...(isTauri() && !isVerified ? { client: 'tauri' } : {}) });
    const url = `${environment.webUrl}/oauth/app?${query}`;

    if (isTauri()) {
      // Over the app on Android, as Browser.open() does below. A computer has only its own browser.
      const open = () => openUrl(url, isAndroid ? 'inAppBrowser' : undefined);
      if (isVerified) await open();
      else await this.showCode(await confirmationCode(challenge), open);
    } else if (Capacitor.isNativePlatform()) {
      await Browser.open({ url });
    } else {
      window.location.assign(url);
    }
  }

  /** Stays open behind the browser, for whoever forgot the code. */
  private async showCode(code: string, open: () => Promise<void>): Promise<void> {
    await this.codeAlert?.dismiss();
    this.codeAlert = await this.alertCtrl.create({
      header:    `${code.slice(0, 3)} ${code.slice(3)}`,
      message:   this.i18n.instant('login.code'),
      buttons:   [
        { text: this.i18n.instant('common.cancel'), role: 'cancel' },
        { text: this.i18n.instant('common.continue'), handler: () => {
          open().catch(err => console.error('[OAuthService] the browser did not open:', err));
          return false;
        } },
      ],
      backdropDismiss: false,
    });
    await this.codeAlert.present();
  }

  async exchange(code: string): Promise<AppTokens> {
    void this.codeAlert?.dismiss();
    const { value: verifier } = await Preferences.get({ key: VERIFIER_KEY });
    if (!verifier) throw new Error('No sign-in was started from this app');
    await Preferences.remove({ key: VERIFIER_KEY });
    return this.authRepo.token(code, verifier);
  }
}
