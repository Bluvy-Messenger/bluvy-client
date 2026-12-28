import { TestBed } from '@angular/core/testing';
import { AppLockService } from './app-lock.service';
import { SyncService } from '../sync/sync.service';

const MINUTE = 60_000;

describe('AppLockService', () => {
  const key = { id: btoa('key'), transports: ['internal'] };
  let now: number;

  const start = () => TestBed.inject(AppLockService);
  const later = (ms: number) => { now += ms; };
  const answer = (flags: number) => ({ response: { authenticatorData: new Uint8Array(37).fill(flags, 32, 33).buffer } }) as unknown as Credential;

  beforeEach(() => {
    localStorage.removeItem('bluvy_lock');
    now = 1_800_000_000_000;
    spyOn(Date, 'now').and.callFake(() => now);
    TestBed.configureTestingModule({ providers: [{ provide: SyncService, useValue: {} }] });
  });
  afterEach(() => localStorage.removeItem('bluvy_lock'));

  it('never locks while it is off', () => {
    const lock = start();
    later(600 * MINUTE);
    window.dispatchEvent(new Event('focus'));
    lock.lock();
    expect(lock.locked()).toBeFalse();
  });

  it('is locked when the app starts, once turned on', () => {
    start().turnOnWithPassphrase(5);
    expect(start().locked()).toBeFalse();
    TestBed.resetTestingModule();
    expect(start().locked()).toBeTrue();
  });

  it('locks after the time chosen, and the first touch after it does not count as use', () => {
    const lock = start();
    lock.turnOnWithPassphrase(5);
    later(4 * MINUTE);
    window.dispatchEvent(new Event('pointerdown'));
    later(4 * MINUTE);
    window.dispatchEvent(new Event('focus'));
    expect(lock.locked()).toBeFalse();
    later(2 * MINUTE);
    window.dispatchEvent(new Event('pointerdown'));
    expect(lock.locked()).toBeTrue();
  });

  it('counts the time again once opened', () => {
    const lock = start();
    lock.turnOnWithPassphrase(1);
    later(2 * MINUTE);
    window.dispatchEvent(new Event('focus'));
    lock.open();
    window.dispatchEvent(new Event('focus'));
    expect(lock.locked()).toBeFalse();
  });

  it('accepts only a person verified by the system, not someone who only touched the key', async () => {
    localStorage.setItem('bluvy_lock', JSON.stringify({ minutes: 5, means: key }));
    const lock = start();
    const ask = spyOn(navigator.credentials, 'get').and.resolveTo(answer(0b001));
    await expectAsync(lock.askSystem('')).toBeRejected();
    ask.and.resolveTo(answer(0b101));
    await expectAsync(lock.askSystem('')).toBeResolved();
    expect(ask.calls.mostRecent().args[0]?.publicKey?.userVerification).toBe('required');
  });

  it('asks nothing of the system when only the passphrase opens it', async () => {
    const lock = start();
    lock.turnOnWithPassphrase(5);
    expect(lock.canAskSystem()).toBeFalse();
    await expectAsync(lock.askSystem('')).toBeRejected();
  });
});
