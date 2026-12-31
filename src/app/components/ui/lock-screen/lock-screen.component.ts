import { Component, inject } from '@angular/core';
import { IonContent, IonIcon } from '@ionic/angular/standalone';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { AppLockService } from '../../../core/app-lock/app-lock.service';
import { AuthService } from '../../../core/auth/auth.service';
import { backupError } from '../../../core/sync/passphrase';

@Component({
  selector: 'app-lock-screen',
  standalone: true,
  imports: [IonContent, IonIcon, TranslatePipe],
  templateUrl: './lock-screen.component.html',
  styleUrls: ['../../../pages/pin-unlock/pin-unlock.page.scss', './lock-screen.component.scss'],
})
export class LockScreenComponent {
  protected readonly lock = inject(AppLockService);
  private readonly auth   = inject(AuthService);
  private readonly i18n   = inject(TranslateService);

  passphrase = '';
  busy       = false;
  error      = '';

  async askSystem(): Promise<void> {
    await this.whileBusy(async () => {
      await this.lock.askSystem(this.i18n.instant('lock.unlock'));
      this.lock.open();
    }, 'lock.refused');
  }

  async usePassphrase(event: Event): Promise<void> {
    event.preventDefault();
    await this.whileBusy(async () => {
      if (await this.lock.knows(this.passphrase)) this.lock.open();
      else this.error = this.i18n.instant('pin_unlock.error.wrong_pin');
    }, 'lock.failed');
  }

  async signOut(): Promise<void> {
    await this.whileBusy(() => this.auth.logout(), 'lock.failed');
  }

  private async whileBusy(work: () => Promise<void>, otherwise: string): Promise<void> {
    if (this.busy) return;
    this.busy  = true;
    this.error = '';
    try {
      await work();
    } catch (err) {
      this.error = this.i18n.instant(backupError(err, 'pin_unlock.error.wrong_pin', otherwise));
    } finally {
      this.busy = false;
    }
  }
}
