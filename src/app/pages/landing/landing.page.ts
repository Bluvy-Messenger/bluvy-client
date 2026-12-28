import { Component, OnInit, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ApiClientService } from '../../core/infrastructure/api-client.service';
import { Capacitor } from '@capacitor/core';
import { isTauri } from '@tauri-apps/api/core';
import { IonContent, IonIcon } from '@ionic/angular/standalone';
import { AuthService } from '../../core/auth/auth.service';
import { SeoService } from '../../core/services/seo.service';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';


import { ROUTES } from '../../core/routes';
import { environment } from '../../../environments/environment';

@Component({
  selector: 'app-landing',
  standalone: true,
  imports: [IonContent, IonIcon, RouterLink, TranslatePipe],
  templateUrl: './landing.page.html',
  styleUrls: ['./landing.page.scss'],
})
export class LandingPage implements OnInit {
  private router   = inject(Router);
  private auth     = inject(AuthService);
  private seo      = inject(SeoService);
  protected i18n   = inject(TranslateService);
  private apiClient = inject(ApiClientService);

  readonly version = environment.version;
  inviter: { displayName: string; handle: string; avatarUrl: string | null } | null = null;
  showFeatures = false;

  async ngOnInit(): Promise<void> {
    const cached = sessionStorage.getItem('bluvy_invite_context');
    if (cached) {
      try {
        const context = JSON.parse(cached);
        if (context.targetDid) {
          const url = `https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(context.targetDid)}`;
          this.apiClient.get<any>(url, { skipAuth: true }).then(profile => {
            this.inviter = {
              displayName: profile.displayName || profile.handle,
              handle: profile.handle,
              avatarUrl: profile.avatar || null
            };
          }).catch(() => {});
        }
      } catch {}
    }

    this.seo.set({
      title:         'Bluvy Messenger',
      description:   'La messagerie privée construite sur Bluesky. Chiffrement de bout en bout MLS, vos clés, votre contrôle. Gratuit sur Web, Android et iOS.',
      canonicalPath: ROUTES.welcome,
    });

    if (this.auth.isAuthenticated()) {
      await this.router.navigate([ROUTES.conversations]);
      return;
    }
    if ((Capacitor.isNativePlatform() || isTauri()) && !cached) {
      await this.router.navigate([ROUTES.login]);
      return;
    }

    // isAuthenticated() is only set after restoreSession() runs — landing is
    // often the first page loaded, before any guard/login.page has had a
    // chance to check stored tokens. A returning user with a still-valid
    // session should skip the marketing page entirely.
    if (await this.auth.restoreSession()) {
      await this.router.navigate([ROUTES.conversations]);
    }
  }

  goToLogin(): void { void this.router.navigate([ROUTES.login]); }
}
