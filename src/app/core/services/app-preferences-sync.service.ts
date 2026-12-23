import { Injectable, Injector, inject } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { AtprotoRepoService } from '../auth/atproto-repo.service';
import { AuthService } from '../auth/auth.service';
import { ThemeService, type ThemeMode, type ThemePalette, type DarkThemeStyle, type AccentColor, type FontFamily, type FontSize } from '../theme/theme.service';
import { environment } from '../../../environments/environment';

@Injectable({ providedIn: 'root' })
export class AppPreferencesSyncService {
  private injector       = inject(Injector);
  private atprotoRepo    = inject(AtprotoRepoService);
  private themeSvc       = inject(ThemeService);
  private translationSvc = inject(TranslateService);

  // Lazy-resolved to break a circular dependency.
  private get authSvc(): AuthService { return this.injector.get(AuthService); }

  private isSyncing = false;
  private saveTimeout: any = null;

  /**
   * Bootstraps user app preferences from PDS upon authentication / session restore.
   * If PDS record exists: applies settings locally.
   * If PDS record is empty: uploads initial local preferences to PDS.
   */
  async bootstrap(): Promise<void> {
    if (this.isSyncing) return;
    if (!this.authSvc.isAuthenticated()) return;
    this.isSyncing = true;

    try {
      const pdsRecord = await this.atprotoRepo.getSettings();

      if (pdsRecord.locale || Object.keys(pdsRecord.theme).length > 0) {
        if (!environment.production) console.log('[AppPreferencesSyncService] Loaded PDS app settings:', pdsRecord);

        // Apply Theme
        if (pdsRecord.theme.mode)       this.themeSvc.setMode(pdsRecord.theme.mode as ThemeMode);
        if (pdsRecord.theme.palette)    this.themeSvc.setPalette(pdsRecord.theme.palette as ThemePalette);
        if (pdsRecord.theme.darkStyle)  this.themeSvc.setDarkStyle(pdsRecord.theme.darkStyle as DarkThemeStyle);
        if (pdsRecord.theme.accent)     this.themeSvc.setAccent(pdsRecord.theme.accent as AccentColor);
        if (pdsRecord.theme.fontFamily) this.themeSvc.setFontFamily(pdsRecord.theme.fontFamily as FontFamily);
        if (pdsRecord.theme.fontSize)   this.themeSvc.setFontSize(pdsRecord.theme.fontSize as FontSize);

        // Apply Locale / Language
        if (pdsRecord.locale && pdsRecord.locale !== this.translationSvc.currentLang()) {
          this.translationSvc.use(pdsRecord.locale);
        }
      } else {
        // Initial sync: Upload current local settings to PDS
        if (!environment.production) console.log('[AppPreferencesSyncService] No PDS record found, initializing PDS settings from local state.');
        await this.syncToPdsNow();
      }
    } catch (err) {
      if (!environment.production) console.warn('[AppPreferencesSyncService] Bootstrap sync failed:', err);
    } finally {
      this.isSyncing = false;
    }
  }

  /**
   * Schedule a debounced update to PDS whenever any app setting is changed.
   */
  scheduleSave(): void {
    if (this.isSyncing) return;
    if (this.saveTimeout) clearTimeout(this.saveTimeout);

    this.saveTimeout = setTimeout(() => {
      void this.syncToPdsNow();
    }, 1000);
  }

  /**
   * Immediately saves current local preferences to PDS.
   */
  async syncToPdsNow(): Promise<void> {
    if (!this.authSvc.isAuthenticated()) return;

    try {
      await this.atprotoRepo.changeSettings({
        theme: {
          mode:       this.themeSvc.mode(),
          palette:    this.themeSvc.palette(),
          darkStyle:  this.themeSvc.darkStyle(),
          accent:     this.themeSvc.accent(),
          fontFamily: this.themeSvc.fontFamily(),
          fontSize:   this.themeSvc.fontSize(),
        },
        locale: this.translationSvc.currentLang() ?? 'fr',
      });
      if (!environment.production) console.log('[AppPreferencesSyncService] Preferences synced to PDS successfully.');
    } catch (err) {
      if (!environment.production) console.warn('[AppPreferencesSyncService] Failed to sync preferences to PDS:', err);
    }
  }
}
