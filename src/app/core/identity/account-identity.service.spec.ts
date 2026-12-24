import { TestBed } from '@angular/core/testing';
import { ApiClientService } from '../infrastructure/api-client.service';
import { AccountIdentityService } from './account-identity.service';

const ME = 'did:plc:me', PEER = 'did:plc:peer', EVE = 'did:plc:eve';

describe('AccountIdentityService, first group received for a conversation', () => {
  let service: AccountIdentityService;
  const api = jasmine.createSpyObj('ApiClientService', ['get', 'put']);

  beforeEach(async () => {
    api.get.and.resolveTo({ type: 'dm', participant: { did: PEER } });
    TestBed.configureTestingModule({ providers: [{ provide: ApiClientService, useValue: api }] });
    service = TestBed.inject(AccountIdentityService);
    await service.clear(ME);
    service.prepare(ME);
    service.open(new Uint8Array(32).fill(1));
  });
  afterEach(() => service.clear(ME));

  const join = (...members: string[]) => service.require().checkMembers('conv', members, []);

  it('holds the two people of a direct conversation, and nobody the server adds', async () => {
    await expectAsync(join(ME, PEER, EVE)).toBeRejectedWith(jasmine.objectContaining({ kind: 'MembershipChanged' }));
    expect(service.unapproved()).toEqual({ conv: [EVE] });
    await expectAsync(join(ME, PEER)).toBeResolved();
  });

  it('waits when the members cannot be read', async () => {
    api.get.and.rejectWith(new Error('offline'));
    await expectAsync(join(ME, PEER)).toBeRejectedWith(jasmine.objectContaining({ kind: 'IdentityUnavailable' }));
    expect(await service.require().approvedIn('conv').catch(() => 'unknown')).toBe('unknown' as never);
  });

  it('cannot be called a group first, then a direct conversation', async () => {
    api.get.and.resolveTo({ type: 'group', participant: { did: PEER } });
    await expectAsync(join(ME, PEER, EVE)).toBeResolved();
    await expectAsync(service.checkPeer('conv', PEER)).toBeRejected();
  });
});
