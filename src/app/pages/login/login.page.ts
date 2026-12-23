import { Component, OnInit, inject } from '@angular/core';
import { Router } from '@angular/router';
import { ApiClientService } from '../../core/infrastructure/api-client.service';
import { IonContent, IonIcon } from '@ionic/angular/standalone';
import { AuthService } from '../../core/auth/auth.service';
import { OAuthService } from '../../core/auth/oauth.service';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';


import { ROUTES } from '../../core/routes';

@Component({
  selector: 'app-login',
  templateUrl: 'login.page.html',
  styleUrls: ['./login.page.scss'],
  standalone: true,
  imports: [IonContent, IonIcon, TranslatePipe],
})
export class LoginPage implements OnInit {
  private router   = inject(Router);
  private auth     = inject(AuthService);
  private oauthSvc = inject(OAuthService);
  private i18n     = inject(TranslateService);
  private apiClient = inject(ApiClientService);

  private handle = '';
  loading  = false;
  checking = true;
  error    = '';

  async ngOnInit(): Promise<void> {
    const cached = sessionStorage.getItem('bluvy_invite_context');
    if (cached) {
      try {
        const context = JSON.parse(cached);
        if (context.viewerDid) {
          const url = `https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(context.viewerDid)}`;
          this.apiClient.get<any>(url, { skipAuth: true }).then(profile => {
            if (profile?.handle) {
              this.handle = profile.handle;
            }
          }).catch(() => {});
        }
      } catch {}
    }

    const isAddingAccount = sessionStorage.getItem('add_account_mode') === 'true';

    if (this.auth.isAuthenticated() && !isAddingAccount) {
      await this.router.navigate([ROUTES.conversations]);
      return;
    }

    if (isAddingAccount) {
      this.checking = false;
      return;
    }

    try {
      const restored = await this.auth.restoreSession();
      if (restored) {
        await this.router.navigate([ROUTES.conversations]);
      }
    } finally {
      this.checking = false;
    }
  }

  async onLogin(): Promise<void> {
    this.loading = true;
    this.error   = '';

    try {
      await this.oauthSvc.signIn(this.handle);
    } catch (err: unknown) {
      console.error('[LoginPage] error during login:', err);
      this.error = this.i18n.instant('login.error.failed');
    } finally {
      this.loading = false;
    }
  }

  openCreateAccount(): void {
    window.open('https://bsky.app', '_blank', 'noopener,noreferrer');
  }

  openLegal(path: string): void {
    void this.router.navigate([path]);
  }
}
