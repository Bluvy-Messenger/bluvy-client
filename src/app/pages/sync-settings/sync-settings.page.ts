import { Component, Input, Output, EventEmitter, OnInit, OnDestroy, inject } from '@angular/core';
import { Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { IonContent, IonIcon } from '@ionic/angular/standalone';
import { SyncService } from '../../core/sync/sync.service';
import { backupError, newPassphraseError } from '../../core/sync/passphrase';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';


import { ROUTES } from '../../core/routes';

@Component({
  selector: 'app-sync-settings',
  standalone: true,
  imports: [IonContent, IonIcon, TranslatePipe],
  templateUrl: './sync-settings.page.html',
  styleUrls: ['./sync-settings.page.scss'],
})
export class SyncSettingsPage implements OnInit, OnDestroy {
  private syncSvc = inject(SyncService);
  private router  = inject(Router);
  private i18n    = inject(TranslateService);
  private subs    = new Subscription();

  mbkAvailable = false;
  working      = false;
  error        = '';

  showChangePin   = false;
  currentPin      = '';
  newPin          = '';
  newPinConfirm   = '';
  pinChanged      = false;

  restoring       = false;
  restoreRestored = 0;
  restoreDone     = false;
  restoreError    = '';

  rebuilding             = false;
  rebuildStep: null | 'confirm1' | 'confirm2' = null;
  rebuildConfirmEnabled  = false;
  rebuildPhase           = '';
  rebuildUploaded        = 0;
  rebuildTotal           = 0;
  rebuildDone            = false;
  rebuildError           = '';

  private rebuildConfirmTimer: ReturnType<typeof setTimeout> | null = null;

  ngOnInit(): void {
    this.mbkAvailable = this.syncSvc.isMbkAvailable();
    this.rebuilding   = this.syncSvc.isRebuilding();

    this.subs.add(
      this.syncSvc.restoreProgress$.subscribe(p => {
        this.restoreRestored = p.restored;
        if (p.done) {
          this.restoring    = false;
          this.restoreDone  = true;
          this.restoreError = p.error ?? '';
        }
      }),
    );

    this.subs.add(
      this.syncSvc.rebuildProgress$.subscribe(p => {
        this.rebuildPhase    = p.phase;
        this.rebuildUploaded = p.uploaded;
        this.rebuildTotal    = p.total;
        if (p.done) {
          this.rebuilding   = false;
          this.rebuildDone  = true;
          this.rebuildError = p.error ?? '';
        }
      }),
    );
  }

  ngOnDestroy(): void {
    this.subs.unsubscribe();
    if (this.rebuildConfirmTimer !== null) clearTimeout(this.rebuildConfirmTimer);
  }

  goBack(): void {
    void this.router.navigate([ROUTES.security]);
  }

  // ── Change PIN ─────────────────────────────────────────────────────────────

  unlock(): void {
    void this.router.navigate([ROUTES.pinUnlock]);
  }

  onCurrentPinInput(event: Event): void {
    this.currentPin = (event.target as HTMLInputElement).value;
  }

  onNewPinInput(event: Event): void {
    this.newPin = (event.target as HTMLInputElement).value;
  }

  onNewPinConfirmInput(event: Event): void {
    this.newPinConfirm = (event.target as HTMLInputElement).value;
  }

  async onChangePin(): Promise<void> {
    this.error = '';
    const problem = newPassphraseError(this.newPin, this.newPinConfirm);
    if (problem) {
      this.error = this.i18n.instant(problem);
      return;
    }
    this.working = true;
    try {
      if (!await this.syncSvc.verifyPin(this.currentPin)) {
        this.error = this.i18n.instant('pin_unlock.error.wrong_pin');
        return;
      }
      await this.syncSvc.changePin(this.newPin);
      this.currentPin    = '';
      this.newPin        = '';
      this.newPinConfirm = '';
      this.showChangePin = false;
      this.pinChanged    = true;
    } catch (err) {
      this.error = this.i18n.instant(backupError(err, 'pin_unlock.error.wrong_pin', 'sync.error.pin_change'));
    } finally {
      this.working = false;
    }
  }

  // ── Restore ────────────────────────────────────────────────────────────────

  restore(): void {
    this.restoring       = true;
    this.restoreRestored = 0;
    this.restoreDone     = false;
    this.restoreError    = '';
    this.syncSvc.startRestore();
  }

  dismissRestore(): void {
    this.restoreDone = false;
  }

  // ── Rebuild ────────────────────────────────────────────────────────────────

  beginRebuild(): void {
    this.rebuildStep = 'confirm1';
  }

  advanceRebuildConfirm(): void {
    this.rebuildStep           = 'confirm2';
    this.rebuildConfirmEnabled = false;
    this.rebuildConfirmTimer   = setTimeout(() => {
      this.rebuildConfirmEnabled = true;
      this.rebuildConfirmTimer   = null;
    }, 3000);
  }

  cancelRebuild(): void {
    if (this.rebuildConfirmTimer !== null) {
      clearTimeout(this.rebuildConfirmTimer);
      this.rebuildConfirmTimer = null;
    }
    this.rebuildStep           = null;
    this.rebuildConfirmEnabled = false;
  }

  confirmRebuild(): void {
    this.rebuildStep  = null;
    this.rebuilding   = true;
    this.rebuildDone  = false;
    this.rebuildError = '';
    this.syncSvc.startRebuild();
  }

  dismissRebuild(): void {
    this.rebuildDone = false;
  }
}
