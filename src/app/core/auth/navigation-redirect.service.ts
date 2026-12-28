import { Injectable, inject, NgZone } from '@angular/core';
import { Router } from '@angular/router';
import { App } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { isTauri } from '@tauri-apps/api/core';
import { getCurrent, onOpenUrl } from '@tauri-apps/plugin-deep-link';
import { firstValueFrom } from 'rxjs';
import { ConversationsService } from '../conversation/conversations.service';
import { AuthService } from './auth.service';
import { ROUTES } from '../routes';

export interface InviteContext {
  targetDid: string;
  viewerDid: string | null;
}

@Injectable({ providedIn: 'root' })
export class NavigationRedirectService {
  private readonly router      = inject(Router);
  private readonly convSvc     = inject(ConversationsService);
  private readonly authSvc     = inject(AuthService);
  private readonly ngZone      = inject(NgZone);

  constructor() {
    this.captureHashContext();
    this.setupNativeLinkListener();
  }

  /**
   * Captures the target DID context from the URL fragment (hash) and stores it in sessionStorage,
   * then clears the hash from the browser address bar.
   */
  captureHashContext(): void {
    if (typeof window === 'undefined') return;
    
    // Hash could contain incoming DIDs: #did:plc:123+did:plc:456 or just #did:plc:123
    const hash = window.location.hash;
    if (!hash) return;

    const match = hash.match(/^#(did:[a-z0-9\.\-:]+)(?:\+(did:[a-z0-9\.\-:]+))?$/i);
    if (match) {
      const targetDid = match[1]!;
      const viewerDid = match[2] || null;

      sessionStorage.setItem('bluvy_invite_context', JSON.stringify({ targetDid, viewerDid }));

      // Clean the address bar to avoid keeping the hash visible
      window.location.hash = '';
      window.history.replaceState(null, '', window.location.pathname);
    }
  }

  /**
   * Checks sessionStorage for any pending invite context. If found and validated,
   * it opens the conversation with that person.
   */
  async processPendingInvite(loggedInUserDid: string): Promise<boolean> {
    const cached = sessionStorage.getItem('bluvy_invite_context');
    if (!cached) return false;

    let context: InviteContext;
    try {
      context = JSON.parse(cached) as InviteContext;
    } catch {
      sessionStorage.removeItem('bluvy_invite_context');
      return false;
    }

    // If a viewerDid was specified, ensure it matches the currently logged-in user
    if (context.viewerDid && context.viewerDid !== loggedInUserDid) {
      sessionStorage.removeItem('bluvy_invite_context');
      return false;
    }

    try {
      const { id: conversationId } = await firstValueFrom(this.convSvc.createOrGetDm(context.targetDid));

      // Only clear the pending invite once it has been fully processed.
      sessionStorage.removeItem('bluvy_invite_context');

      // Navigate straight to the conversation page
      void this.router.navigate([ROUTES.conversation(conversationId)]);
      return true;
    } catch {
      // Leave the context in place so the next attempt (e.g. re-entering
      // the conversations tab) can retry instead of losing the invite.
    }

    return false;
  }

  private setupNativeLinkListener(): void {
    if (isTauri()) {
      void this.listenToTauriLinks();
      return;
    }
    void App.addListener('appUrlOpen', ({ url }) => this.openLink(url));
  }

  /** bluvy://app/ then the same path as on the site, or on Android the site's own address. */
  private async listenToTauriLinks(): Promise<void> {
    const openOnce = (url: string): void => {
      sessionStorage.setItem('tauri.last_link', url);
      this.openLink(url);
    };
    await onOpenUrl(urls => urls.forEach(openOnce));
    // The one that started the app. The last one is given again each time the page is loaded.
    const [last] = await getCurrent() ?? [];
    if (last && last !== sessionStorage.getItem('tauri.last_link')) openOnce(last);
  }

  private openLink(url: string): void {
    try {
      const parsedUrl = new URL(url);
      if (parsedUrl.pathname === ROUTES.signInCallback || parsedUrl.pathname === '/oauth/android/callback') {
        void Browser.close().catch(() => {});
        void this.ngZone.run(() => this.router.navigate([ROUTES.signInCallback], { queryParams: { code: parsedUrl.searchParams.get('code') } }));
        return;
      }

      // An invite link will contain the target DID in the hash (e.g., #did:plc:...)
      const hash = parsedUrl.hash;
      if (!hash) return;

      const match = hash.match(/^#(did:[a-z0-9\.\-:]+)(?:\+(did:[a-z0-9\.\-:]+))?$/i);
      if (match) {
        const targetDid = match[1]!;
        const viewerDid = match[2] || null;

        sessionStorage.setItem('bluvy_invite_context', JSON.stringify({ targetDid, viewerDid }));

        this.ngZone.run(async () => {
          if (this.authSvc.isAuthenticated()) {
            const user = this.authSvc.currentUser();
            if (user) {
              await this.processPendingInvite(user.did);
            }
          }
        });
      }
    } catch (err) {
      console.error('[NavigationRedirectService] appUrlOpen error:', err);
    }
  }
}
