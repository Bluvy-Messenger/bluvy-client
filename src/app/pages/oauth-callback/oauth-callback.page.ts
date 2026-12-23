import { Component, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { IonContent } from '@ionic/angular/standalone';
import { TranslatePipe } from '@ngx-translate/core';
import { distinctUntilChanged, map } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';

@Component({
  selector: 'app-oauth-callback',
  templateUrl: 'oauth-callback.page.html',
  styleUrls: ['oauth-callback.page.scss'],
  standalone: true,
  imports: [IonContent, RouterLink, TranslatePipe],
})
export class OauthCallbackPage {
  private auth = inject(AuthService);

  failed = false;

  constructor() {
    // Ionic keeps the page: a second sign-in may reach this same one.
    inject(ActivatedRoute).queryParamMap
      .pipe(map(params => params.get('code')), distinctUntilChanged(), takeUntilDestroyed())
      .subscribe(code => void this.finish(code));
  }

  private async finish(code: string | null): Promise<void> {
    this.failed = false;
    try {
      if (!code) throw new Error('No code');
      await this.auth.completeSignIn(code);
    } catch (err) {
      console.error('[OauthCallbackPage] sign-in failed:', err);
      this.failed = true;
    }
  }
}
