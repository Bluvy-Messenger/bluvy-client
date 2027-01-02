import './app/core/infrastructure/webcrypto-polyfill';
import { startConsoleCapture } from './app/core/journal/journal.service';

// Must run before anything else in the app can log -- including
// checkAndClearCache() below, the hash-parsing block right after this, and
// Angular's own bootstrap/APP_INITIALIZER/OAuth init -- so no boot-time log
// is lost just because JournalService (constructed later, inside
// AppComponent) doesn't exist yet. Entries are buffered in memory until
// JournalService's IndexedDB is ready to persist them.
startConsoleCapture();

if (typeof window !== 'undefined' && window.location.hash) {
  const hash = window.location.hash;
  const match = hash.match(/^#(did:[a-z0-9\.\-:]+)(?:\+(did:[a-z0-9\.\-:]+))?$/i);
  if (match) {
    const targetDid = match[1]!;
    const viewerDid = match[2] || null;
    sessionStorage.setItem('bluvy_invite_context', JSON.stringify({ targetDid, viewerDid }));
    // Clear hash immediately so the router doesn't get confused
    window.location.hash = '';
    window.history.replaceState(null, '', window.location.pathname);
  }
}

import { bootstrapApplication } from '@angular/platform-browser';
import { RouteReuseStrategy, provideRouter, withPreloading, PreloadAllModules } from '@angular/router';
import { IonicRouteStrategy, provideIonicAngular, ToastController } from '@ionic/angular/standalone';
import { provideHttpClient } from '@angular/common/http';
import { Injectable, ErrorHandler, inject, isDevMode } from '@angular/core';
import { environment } from './environments/environment';

import { routes } from './app/app.routes';
import { AppComponent } from './app/app.component';
import { MlsCoordinatorBase } from './app/core/mls/coordinator/mls-coordinator.base';
import { MlsCoordinatorService } from './app/core/mls/coordinator/mls-coordinator.service';
import { provideServiceWorker } from '@angular/service-worker';
import { Capacitor } from '@capacitor/core';
import { isTauri } from '@tauri-apps/api/core';
import { openUrl } from '@tauri-apps/plugin-opener';
import { provideTranslateService } from '@ngx-translate/core';
import { provideTranslateHttpLoader } from '@ngx-translate/http-loader';

function detectInitialLocale(): string {
  const saved = localStorage.getItem('bluvy_locale');
  if (saved === 'fr' || saved === 'en') return saved;
  return navigator.language.toLowerCase().startsWith('fr') ? 'fr' : 'en';
}

@Injectable()
class GlobalErrorHandler implements ErrorHandler {
  private readonly toastCtrl = inject(ToastController);

  handleError(error: unknown): void {
    console.error('[GlobalError]', error);
    void this.toastCtrl.create({
      message:  'An unexpected error occurred.',
      duration: 3000,
      color:    'danger',
      position: 'bottom',
    }).then(t => t.present()).catch(() => {});
  }
}

async function checkAndClearCache(): Promise<boolean> {
  if (typeof window === 'undefined') return false;

  const currentVersion = environment.version;
  const cachedVersion  = localStorage.getItem('bluvy_app_version');

  if (cachedVersion && cachedVersion !== currentVersion) {
    console.log(`[Version Update] App version changed from ${cachedVersion} to ${currentVersion}. Clearing cache storage and service workers...`);
    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map(key => caches.delete(key)));
      }
      if ('serviceWorker' in navigator) {
        const registrations = await navigator.serviceWorker.getRegistrations();
        await Promise.all(registrations.map(reg => reg.unregister()));
      }
      sessionStorage.clear();

      localStorage.setItem('bluvy_app_version', currentVersion);
      window.location.reload();
      return true; // Reloading, skip bootstrap
    } catch (err) {
      console.error('[Version Update] Error clearing cache:', err);
    }
  }

  if (!cachedVersion) {
    localStorage.setItem('bluvy_app_version', currentVersion);
  }
  return false;
}

// An app's window opens no other: links go to the browser.
if (isTauri()) window.open = url => { if (url) void openUrl(url); return null; };

void checkAndClearCache().then((reloading) => {
  if (reloading) return;

  bootstrapApplication(AppComponent, {
    providers: [
      { provide: RouteReuseStrategy, useClass: IonicRouteStrategy },
      { provide: ErrorHandler, useClass: GlobalErrorHandler },
      provideIonicAngular(),
      // The Tauri app has its pages on the device already.
      isTauri() ? provideRouter(routes) : provideRouter(routes, withPreloading(PreloadAllModules)),
      provideHttpClient(),
      { provide: MlsCoordinatorBase, useExisting: MlsCoordinatorService },
      // custom-service-worker.js wraps ngsw-worker.js (importScripts) and adds
      // Web Push handling on top — asset caching behavior is unchanged.
      provideServiceWorker('custom-service-worker.js', {
        enabled: !isDevMode() && !Capacitor.isNativePlatform() && !isTauri(),
        registrationStrategy: 'registerWhenStable:30000'
      }),
      provideTranslateService({
        loader: provideTranslateHttpLoader({ prefix: '/assets/i18n/', suffix: '.json' }),
        fallbackLang: 'fr',
        lang: detectInitialLocale(),
      }),
    ],
  });
});
