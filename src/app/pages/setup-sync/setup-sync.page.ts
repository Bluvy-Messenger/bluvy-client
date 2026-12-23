import { Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonContent, IonIcon, IonCheckbox } from '@ionic/angular/standalone';
import { SyncService } from '../../core/sync/sync.service';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';


import { AuthService } from '../../core/auth/auth.service';
import { backupError, newPassphraseError } from '../../core/sync/passphrase';

@Component({
  selector: 'app-setup-sync',
  standalone: true,
  imports: [FormsModule, IonContent, IonIcon, IonCheckbox, TranslatePipe],
  templateUrl: './setup-sync.page.html',
  styleUrls: ['./setup-sync.page.scss'],
})
export class SetupSyncPage {
  private syncSvc = inject(SyncService);
  private authSvc = inject(AuthService);
  private i18n    = inject(TranslateService);

  step           = 'pin' as 'pin' | 'key';
  pin            = '';
  pinConfirm     = '';
  working        = false;
  error          = '';
  recoveryKey    = '';
  recoveryChunks = [] as string[];
  acknowledged   = false;

  async onSetupPin(): Promise<void> {
    this.error = '';
    const problem = newPassphraseError(this.pin, this.pinConfirm);
    if (problem) {
      this.error = this.i18n.instant(problem);
      return;
    }
    this.working = true;
    try {
      const result        = await this.syncSvc.setupSync(this.pin);
      this.recoveryKey    = result.recoveryKey;
      this.recoveryChunks = this.chunk(result.recoveryKey, 8);
      this.pin            = '';
      this.pinConfirm     = '';
      this.step           = 'key';
    } catch (err) {
      this.error = this.i18n.instant(backupError(err, 'setup_sync.error.setup', 'setup_sync.error.setup'));
    } finally {
      this.working = false;
    }
  }

  async copyKey(): Promise<void> {
    try { await navigator.clipboard.writeText(this.recoveryKey); } catch { /* ignore */ }
  }

  async onContinue(): Promise<void> {
    this.working = true;
    this.error   = '';
    try {
      await this.authSvc.enter();
      // Ionic may keep this page: the key must not stay in it.
      this.recoveryKey    = '';
      this.recoveryChunks = [];
    } catch (err) {
      this.error = this.i18n.instant(backupError(err, 'setup_sync.error.setup', 'setup_sync.error.setup'));
    } finally {
      this.working = false;
    }
  }

  private chunk(s: string, n: number): string[] {
    const out: string[] = [];
    for (let i = 0; i < s.length; i += n) out.push(s.slice(i, i + n));
    return out;
  }
}
