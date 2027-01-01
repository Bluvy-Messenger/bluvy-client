import { FakeMlsBackend, Device, makeGroup } from './testing/mls-multidevice-harness';
import type { UserProfile } from '../auth/auth.types';
import type { DeviceInfo } from '../device/device.types';

const ALICE: UserProfile = { did: 'did:plc:alice', handle: 'alice.test', displayName: 'Alice', avatarUrl: null };
const BOB: UserProfile = { did: 'did:plc:bob', handle: 'bob.test', displayName: 'Bob', avatarUrl: null };
const PHONE: DeviceInfo = { id: 'device-a1', name: 'Phone', platform: 'android' };
const LAPTOP: DeviceInfo = { id: 'device-a2', name: 'Laptop', platform: 'web' };
const BOBS: DeviceInfo = { id: 'device-b1', name: 'Web', platform: 'web' };
const CONV = 'conv-renewal';

describe('MLS multi-device invariants — key renewal (real ts-mls crypto)', () => {
  let backend: FakeMlsBackend, phone: Device, laptop: Device, bob: Device;

  beforeEach(async () => {
    backend = new FakeMlsBackend();
    phone  = new Device(backend, ALICE, PHONE);
    laptop = new Device(backend, ALICE, LAPTOP);
    bob    = new Device(backend, BOB, BOBS);
    await makeGroup(CONV, backend, phone, [laptop, bob]);
  });

  const setRenewedAt = (d: Device, at: number) => d.storage.seed(d.scope, { ...d.storage.raw(d.scope)!, keysRenewedAt: { [CONV]: at } });
  const makeDue = (d: Device) => setRenewedAt(d, Date.now() - 31 * 24 * 60 * 60 * 1000);
  const renew   = (d: Device) => d.membershipSvc.renewKeysIfDue(CONV, d.user, d.device);
  const catchUp = (d: Device) => d.commitSvc.catchUpMissedCommits(CONV, d.user, d.device);
  const send    = (d: Device, text: string) => d.messageCryptoSvc.encryptMessage(CONV, d.user, d.device, text);
  const read    = (d: Device, message: string) => d.messageCryptoSvc.decryptMessage(CONV, d.user, d.device, message);

  async function expectAllAgree(): Promise<void> {
    for (const d of [phone, laptop, bob]) await catchUp(d);
    for (const from of [phone, laptop, bob]) {
      const message = await send(from, `from ${from.device.id}`);
      for (const to of [phone, laptop, bob]) if (to !== from) expect(await read(to, message)).toBe(`from ${from.device.id}`);
    }
  }

  it('starts counting at the first opening, then renews after 30 days, once', async () => {
    await renew(phone);
    expect(phone.epoch(CONV)).toBe(1);
    expect(phone.storage.raw(phone.scope)!.keysRenewedAt![CONV]).toBeGreaterThan(Date.now() - 60_000);
    makeDue(phone);
    await renew(phone);
    await renew(phone);
    expect(phone.epoch(CONV)).toBe(2);
    expect(phone.storage.raw(phone.scope)!.ownCommits?.[CONV]).toBeUndefined();
    expect(backend.isLocked(CONV)).toBeFalse();
    await expectAllAgree();
  });

  it('a stolen copy of the keys opens nothing sent after the renewal', async () => {
    const thief = new Device(backend, ALICE, PHONE);
    thief.seedGroupState(CONV, phone.getGroupStateB64(CONV)!);
    await catchUp(bob);
    expect(await read(thief, await send(bob, 'before'))).toBe('before');

    makeDue(phone);
    await renew(phone);
    await catchUp(bob);
    await expectAsync(catchUp(thief)).toBeRejected(); // it has the public commit, not the new private keys
    await expectAsync(read(thief, await send(bob, 'after'))).toBeRejected();
  });

  it('a removed device cannot compute the keys used after its removal', async () => {
    const before = laptop.getGroupStateB64(CONV)!;
    await phone.membershipSvc.removeRevokedDeviceFromAllGroups(LAPTOP.id, ALICE, PHONE);
    expect(phone.epoch(CONV)).toBe(2); // the removal brings new keys by itself
    await catchUp(bob);
    const message = await send(phone, 'without the laptop');
    expect(await read(bob, message)).toBe('without the laptop');

    // With all it can have: its last state, then what the public commit makes of it.
    await expectAsync(read(laptop, message)).toBeRejected();
    await catchUp(laptop).catch(() => 0);
    await expectAsync(read(laptop, message)).toBeRejected();
    expect(laptop.getClientState(CONV).keySchedule.exporterSecret).not.toEqual(phone.getClientState(CONV).keySchedule.exporterSecret);
    laptop.seedGroupState(CONV, before);
    await expectAsync(read(laptop, message)).toBeRejected();
  });

  it('loses no message sent while the keys change', async () => {
    makeDue(phone);
    backend.delayRangeMs = [1, 5];
    const early = await send(bob, 'early');
    const renewing = renew(phone);
    const [fromBob, fromPhone] = await Promise.all([send(bob, 'meanwhile'), send(phone, 'mine')]);
    await renewing;
    for (const [message, text] of [[early, 'early'], [fromBob, 'meanwhile']]) expect(await read(phone, message!)).toBe(text!);
    await catchUp(bob);
    expect(await read(bob, fromPhone)).toBe('mine');
    await expectAllAgree();
  });

  it('devices renewing at the same time end up in the same group', async () => {
    for (let round = 0; round < 5; round++) {
      for (const d of [phone, laptop, bob]) makeDue(d);
      backend.delayRangeMs = [0, 5];
      await Promise.allSettled([phone, laptop, bob].map(renew));
      backend.delayRangeMs = [0, 0];
      await expectAllAgree();
    }
    expect(phone.epoch(CONV)).toBeGreaterThan(1);
  });

  it('a refused commit costs nothing: the group goes back to its keys', async () => {
    makeDue(phone);
    spyOn(backend, 'postCommit').and.rejectWith({ status: 409 });
    await expectAsync(renew(phone)).toBeRejected();
    expect(phone.epoch(CONV)).toBe(1);
    expect(backend.isLocked(CONV)).toBeFalse();
    await expectAllAgree();
  });

  it('keeps its new keys when the server took the commit but its answer was lost', async () => {
    makeDue(phone);
    const post = backend.postCommit.bind(backend);
    spyOn(backend, 'postCommit').and.callFake(async (...args) => { await post(...args); throw new Error('network'); });
    await expectAsync(renew(phone)).toBeRejected();
    expect(phone.epoch(CONV)).toBe(2);
    expect(phone.storage.raw(phone.scope)!.keysRenewedAt![CONV]).toBeGreaterThan(Date.now() - 60_000);
    await expectAllAgree();
  });

  for (const accepted of [true, false]) {
    it(`survives a crash before the answer, the commit being ${accepted ? 'accepted' : 'never received'}`, async () => {
      makeDue(phone);
      const post = backend.postCommit.bind(backend);
      let reached!: () => void;
      const atServer = new Promise<void>(resolve => { reached = resolve; });
      const spy = spyOn(backend, 'postCommit').and.callFake(async (...args) => {
        if (accepted) await post(...args);
        reached();
        return new Promise(() => {}); // the app dies here
      });
      void renew(phone);
      await atServer;
      spy.and.callThrough();

      const restarted = new Device(backend, ALICE, PHONE);
      restarted.storage.seed(phone.scope, phone.storage.raw(phone.scope)!);
      phone = restarted;
      await phone.membershipSvc.recoverPendingRemovals(ALICE, PHONE);
      expect(phone.epoch(CONV)).toBe(accepted ? 2 : 1);
      await expectAllAgree();
    });
  }

  it('leaves the group alone while another device is changing it', async () => {
    makeDue(phone);
    await backend.acquireCommitLock(CONV, BOBS.id);
    await renew(phone);
    expect(phone.epoch(CONV)).toBe(1);
    expect(backend.isLocked(CONV)).toBeTrue();
  });
});
