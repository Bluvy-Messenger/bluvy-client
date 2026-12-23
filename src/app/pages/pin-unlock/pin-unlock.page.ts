import { Component, OnInit, OnDestroy, inject } from '@angular/core';
import { Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { IonContent, IonIcon } from '@ionic/angular/standalone';
import { AuthService } from '../../core/auth/auth.service';
import { SyncService } from '../../core/sync/sync.service';
import { backupError } from '../../core/sync/passphrase';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';


import { ROUTES } from '../../core/routes';

@Component({
  selector: 'app-pin-unlock',
  standalone: true,
  imports: [IonContent, IonIcon, TranslatePipe],
  templateUrl: './pin-unlock.page.html',
  styleUrls: ['./pin-unlock.page.scss'],
})
export class PinUnlockPage implements OnInit, OnDestroy {
  private syncSvc     = inject(SyncService);
  private authSvc     = inject(AuthService);
  private router      = inject(Router);
  private i18n        = inject(TranslateService);
  private subs        = new Subscription();

  pin        = '';
  unlocking  = false;
  restoring  = false;
  restored   = 0;
  error      = '';

  ngOnInit(): void {
    this.subs.add(
      this.syncSvc.restoreProgress$.subscribe(p => {
        this.restored = p.restored;
      }),
    );
  }

  ngOnDestroy(): void {
    this.subs.unsubscribe();
  }

  async onUnlock(): Promise<void> {
    const pin = this.pin;
    if (!pin) return;
    this.unlocking = true;
    this.error     = '';
    try {
      await this.syncSvc.unlockWithPin(pin);

      this.restoring = true;
      await this.syncSvc.restore();
      await this.authSvc.enter();
      this.pin = '';
    } catch (err: unknown) {
      this.error = this.i18n.instant(backupError(err, 'pin_unlock.error.wrong_pin', 'pin_unlock.error.unlock'));
    } finally {
      this.restoring = false;
      this.unlocking = false;
    }
  }

  goToRecovery(): void {
    void this.router.navigate([ROUTES.recoveryUnlock]);
  }
}
