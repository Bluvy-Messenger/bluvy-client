import { Injectable, Injector, NgZone, computed, inject, signal } from '@angular/core';
import { BiometricAuth } from '@aparajita/capacitor-biometric-auth';
import { Capacitor } from '@capacitor/core';
import { isTauri } from '@tauri-apps/api/core';
import { authenticate } from '@tauri-apps/plugin-biometric';
import { platform } from '@tauri-apps/plugin-os';
import { SyncService } from '../sync/sync.service';
import { createLocalKey, verifyLocalKey, type LocalKey } from './local-key';

/** How the person is recognised: by the phone, by a key of this browser's own, or only by the passphrase. */
type Means = 'phone' | LocalKey | null;
interface LockSetting { minutes: number; means: Means }

const SETTING = 'bluvy_lock';
const TICK_MS = 10_000;

/**
 * Hides the messages when the app starts and after a while without use, until
 * the person is recognised. A screen, not an encryption: messages still arrive
 * behind it, and notifications with them.
 */
@Injectable({ providedIn: 'root' })
export class AppLockService {
  private readonly injector = inject(Injector);
  private readonly zone     = inject(NgZone);

  readonly setting = signal<LockSetting | null>(JSON.parse(localStorage.getItem(SETTING) ?? 'null'));
  readonly locked  = signal(this.setting() !== null);
  readonly canAskSystem = computed(() => !!this.setting()?.means);

  private lastUsed = Date.now();

  constructor() {
    this.zone.runOutsideAngular(() => {
      for (const event of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart']) window.addEventListener(event, () => this.used(), { capture: true, passive: true });
      window.addEventListener('focus', () => this.check());
      document.addEventListener('visibilitychange', () => this.check());
      setInterval(() => this.check(), TICK_MS);
    });
  }

  /** Whether this system can recognise the person. */
  async isSystemReady(): Promise<boolean> {
    try {
      if (Capacitor.isNativePlatform()) {
        const { isAvailable, deviceIsSecure } = await BiometricAuth.checkBiometry();
        return isAvailable || deviceIsSecure;
      }
      // Its plugin only tells about fingerprints and faces, but accepts the phone's own code too.
      if (this.isTauriPhone()) return true;
      return 'PublicKeyCredential' in window;
    } catch (err) {
      console.warn('[AppLock] the system does not say whether it can recognise someone:', err);
      return false;
    }
  }

  async knows(passphrase: string): Promise<boolean> {
    return this.injector.get(SyncService).verifyPin(passphrase);
  }

  /** Throws unless the system recognises the person. */
  async askSystem(reason: string): Promise<void> {
    const means = this.setting()?.means;
    if (!means) throw new Error('The system was not asked to recognise anyone');
    if (means === 'phone') await this.askPhone(reason);
    else await verifyLocalKey(means);
  }

  /** The system recognises the person once, to be sure that it will again. */
  async turnOnWithSystem(minutes: number, reason: string): Promise<void> {
    if (Capacitor.isNativePlatform() || this.isTauriPhone()) {
      await this.askPhone(reason);
      this.save({ minutes, means: 'phone' });
    } else {
      this.save({ minutes, means: await createLocalKey() });
    }
  }

  turnOnWithPassphrase(minutes: number): void {
    this.save({ minutes, means: null });
  }

  setMinutes(minutes: number): void {
    const setting = this.setting();
    if (setting) this.save({ ...setting, minutes });
  }

  turnOff(): void {
    this.save(null);
    this.open();
  }

  lock(): void {
    this.zone.run(() => this.locked.set(this.setting() !== null));
  }

  /** Once the person is recognised. */
  open(): void {
    this.lastUsed = Date.now();
    this.locked.set(false);
  }

  private save(setting: LockSetting | null): void {
    if (setting) localStorage.setItem(SETTING, JSON.stringify(setting));
    else localStorage.removeItem(SETTING);
    this.lastUsed = Date.now();
    this.setting.set(setting);
  }

  /** Times are compared: a timer does not count while the device sleeps. */
  private check(): void {
    const setting = this.setting();
    if (setting && !this.locked() && Date.now() - this.lastUsed > setting.minutes * 60_000) this.lock();
  }

  /** Checked first: after a pause, the first touch must not count as use. */
  private used(): void {
    this.check();
    if (!this.locked()) this.lastUsed = Date.now();
  }

  private isTauriPhone(): boolean {
    return isTauri() && platform() === 'android';
  }

  private async askPhone(reason: string): Promise<void> {
    if (Capacitor.isNativePlatform()) await BiometricAuth.authenticate({ reason, allowDeviceCredential: true });
    else await authenticate(reason, { allowDeviceCredential: true });
  }
}
