import { Component, inject } from '@angular/core';
import { IonContent, IonIcon } from '@ionic/angular/standalone';
import { AuthService } from '../../core/auth/auth.service';
import { SyncService } from '../../core/sync/sync.service';
import { backupError, newPassphraseError } from '../../core/sync/passphrase';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';



@Component({
  selector: 'app-recovery-unlock',
  standalone: true,
  imports: [IonContent, IonIcon, TranslatePipe],
  templateUrl: './recovery-unlock.page.html',
  styleUrls: ['./recovery-unlock.page.scss'],
})
export class RecoveryUnlockPage {
  private syncSvc     = inject(SyncService);
  private authSvc     = inject(AuthService);
  private i18n        = inject(TranslateService);

  step            = 'key' as 'key' | 'pin';
  recoveryInput   = '';
  pin             = '';
  pinConfirm      = '';
  working         = false;
  error           = '';

  async onUnlockWithRecovery(): Promise<void> {
    const key = this.recoveryInput.trim();
    if (!key) return;
    this.working = true;
    this.error   = '';
    try {
      await this.syncSvc.unlockWithRecoveryKey(key);
      await this.syncSvc.restore();
      this.recoveryInput = '';
      this.step = 'pin';
    } catch (err) {
      // A key that is not base58 fails before any request.
      const otherwise = (err as { status?: number } | null)?.status === undefined ? 'recovery_unlock.error.invalid_key' : 'recovery_unlock.error.unlock';
      this.error = this.i18n.instant(backupError(err, 'recovery_unlock.error.invalid_key', otherwise));
    } finally {
      this.working = false;
    }
  }

  async onSetNewPin(): Promise<void> {
    this.error = '';
    const problem = newPassphraseError(this.pin, this.pinConfirm);
    if (problem) {
      this.error = this.i18n.instant(problem);
      return;
    }
    this.working = true;
    try {
      await this.syncSvc.changePin(this.pin);
      await this.authSvc.enter();
      this.pin        = '';
      this.pinConfirm = '';
      this.step       = 'key';
    } catch (err) {
      this.error = this.i18n.instant(backupError(err, 'recovery_unlock.error.unlock', 'sync.error.pin_change'));
    } finally {
      this.working = false;
    }
  }
}
