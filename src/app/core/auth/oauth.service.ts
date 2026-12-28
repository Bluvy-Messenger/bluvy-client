import { Injectable, inject } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { isTauri } from '@tauri-apps/api/core';
import { openUrl } from '@tauri-apps/plugin-opener';
import { Browser } from '@capacitor/browser';
import { Preferences } from '@capacitor/preferences';
import { environment } from '../../../environments/environment';
import { AuthRepository } from './auth.repository';
import type { AppTokens } from './auth.types';

const VERIFIER_KEY = 'auth.signIn.verifier';

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}

/**
 * Sign-in happens on the site, in the system browser. It comes back through
 * an App Link with a code that is good once, and only with the secret kept
 * here (PKCE): another app that caught the link could not use it.
 */
@Injectable({ providedIn: 'root' })
export class OAuthService {
  private readonly authRepo = inject(AuthRepository);

  /** @param handle fills the username in on the site */
  async signIn(handle?: string): Promise<void> {
    const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
    // Not in memory only: Android may kill the app while the browser is open.
    await Preferences.set({ key: VERIFIER_KEY, value: verifier });
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    const query = new URLSearchParams({ challenge: base64url(new Uint8Array(digest)), ...(handle ? { handle } : {}), ...(isTauri() ? { client: 'tauri' } : {}) });
    const url = `${environment.webUrl}/oauth/app?${query}`;

    if (isTauri()) {
      await openUrl(url);
    } else if (Capacitor.isNativePlatform()) {
      await Browser.open({ url });
    } else {
      window.location.assign(url);
    }
  }

  async exchange(code: string): Promise<AppTokens> {
    const { value: verifier } = await Preferences.get({ key: VERIFIER_KEY });
    if (!verifier) throw new Error('No sign-in was started from this app');
    await Preferences.remove({ key: VERIFIER_KEY });
    return this.authRepo.token(code, verifier);
  }
}
