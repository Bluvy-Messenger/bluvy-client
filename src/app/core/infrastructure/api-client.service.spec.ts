import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { ApiClientService } from './api-client.service';
import { TokenRepository } from './token.repository';

describe('ApiClientService session', () => {
  let api: ApiClientService;
  let tokens: jasmine.SpyObj<TokenRepository>;
  let refreshes: number;
  let ended: unknown[];
  let refuse: HttpErrorResponse | Error | null;

  const failure = (status: number, code: string) => new HttpErrorResponse({ status, error: { error: { code } } });

  beforeEach(() => {
    let access = 'old';
    refreshes = 0;
    refuse = null;
    ended = [];
    tokens = jasmine.createSpyObj('TokenRepository', ['getAccessToken', 'getRefreshToken', 'getActiveDid', 'setAccessToken', 'setRefreshToken']);
    tokens.getAccessToken.and.callFake(async () => access);
    tokens.setAccessToken.and.callFake(async token => { access = token; });
    tokens.getRefreshToken.and.resolveTo('r');
    tokens.getActiveDid.and.resolveTo('did:plc:alice');
    TestBed.configureTestingModule({ providers: [provideHttpClient(), { provide: TokenRepository, useValue: tokens }] });
    api = TestBed.inject(ApiClientService);
    api.sessionEnded$.subscribe(event => ended.push(event));
    spyOn(api as any, 'send').and.callFake(async (_method: string, url: string, _body: unknown, headers: Record<string, string>) => {
      if (url.endsWith('/v1/auth/refresh')) {
        refreshes++;
        if (refuse) throw refuse;
        return { accessToken: 'new', refreshToken: 'r2' };
      }
      if (url.endsWith('/v1/settings')) throw failure(403, 'PDS_ACCESS_REQUIRED');
      if (headers['Authorization'] !== 'Bearer new') throw failure(401, 'UNAUTHORIZED');
      return 'ok';
    });
  });

  it('refreshes once for several refused requests, then sends them again', async () => {
    expect(await Promise.all([api.get<string>('/v1/a'), api.get<string>('/v1/b')])).toEqual(['ok', 'ok']);
    expect(refreshes).toBe(1);
    expect(tokens.setRefreshToken).toHaveBeenCalledOnceWith('r2', 'did:plc:alice');
    expect(ended).toEqual([]);
  });

  it('ends the session only when the server refuses, and says when the device was disconnected', async () => {
    for (const error of [failure(500, 'INTERNAL_ERROR'), failure(429, 'RATE_LIMIT_EXCEEDED'), new Error('offline')]) {
      refuse = error;
      await expectAsync(api.get('/v1/a')).toBeRejected();
    }
    expect(ended).toEqual([]);

    refuse = failure(401, 'DEVICE_REVOKED');
    await expectAsync(api.get('/v1/a')).toBeRejected();
    expect(ended).toEqual([{ did: 'did:plc:alice', deviceRevoked: true }]);
  });

  it('tells when the server lost its access to the PDS', async () => {
    await expectAsync(api.get('/v1/settings')).toBeRejected();
    expect(api.pdsAccessLost()).toBeTrue();
  });
});
