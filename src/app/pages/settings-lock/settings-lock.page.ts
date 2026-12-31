import { Component, OnInit, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { IonContent, IonIcon } from '@ionic/angular/standalone';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { AppLockService } from '../../core/app-lock/app-lock.service';
import { ROUTES } from '../../core/routes';
import { backupError } from '../../core/sync/passphrase';

@Component({
  selector: 'app-settings-lock',
  standalone: true,
  imports: [IonContent, IonIcon, TranslatePipe],
  templateUrl: './settings-lock.page.html',
  styleUrls: ['../pin-unlock/pin-unlock.page.scss', '../settings-notifications/settings-notifications.page.scss'],
})
export class SettingsLockPage implements OnInit {
  protected readonly lock = inject(AppLockService);
  private readonly router = inject(Router);
  private readonly i18n   = inject(TranslateService);

  readonly choices = [1, 5, 15, 30, 60];
  readonly isSystemReady = signal(false);

  minutes    = this.lock.setting()?.minutes ?? 5;
  passphrase = '';
  busy       = false;
  error      = '';

  async ngOnInit(): Promise<void> {
    this.isSystemReady.set(await this.lock.isSystemReady());
  }

  goBack(): void {
    void this.router.navigate([ROUTES.menu]);
  }

  choose(minutes: number): void {
    this.minutes = minutes;
    this.lock.setMinutes(minutes);
  }

  async withSystem(): Promise<void> {
    await this.change(async () => {
      if (!this.lock.setting()) return this.lock.turnOnWithSystem(this.minutes, this.i18n.instant('lock.turn_on'));
      await this.lock.askSystem(this.i18n.instant('lock.turn_off'));
      this.lock.turnOff();
    }, 'lock.refused');
  }

  async withPassphrase(event: Event): Promise<void> {
    event.preventDefault();
    await this.change(async () => {
      if (!await this.lock.knows(this.passphrase)) {
        this.error = this.i18n.instant('pin_unlock.error.wrong_pin');
        return;
      }
      this.passphrase = '';
      if (this.lock.setting()) this.lock.turnOff();
      else this.lock.turnOnWithPassphrase(this.minutes);
    }, 'lock.failed');
  }

  private async change(work: () => Promise<void>, otherwise: string): Promise<void> {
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
