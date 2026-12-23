import { Injectable, inject } from '@angular/core';
import { ApiClientService, type ApiHttpOptions } from '../infrastructure/api-client.service';
import type { AppTokens, AuthSessionResponse } from './auth.types';

/** For an account that is not the active one, or not yet. */
const as = (accessToken: string): ApiHttpOptions => ({ skipAuth: true, headers: { Authorization: `Bearer ${accessToken}` } });

@Injectable({ providedIn: 'root' })
export class AuthRepository {
  private apiClient = inject(ApiClientService);

  async token(code: string, verifier: string): Promise<AppTokens> {
    return this.apiClient.post<AppTokens>('/v1/auth/token', { code, verifier }, { skipAuth: true });
  }

  async getSession(accessToken?: string): Promise<AuthSessionResponse> {
    return this.apiClient.get<AuthSessionResponse>('/v1/auth/me', accessToken ? as(accessToken) : undefined);
  }

  async registerDevice(
    accessToken: string,
    device:      { id: string; name: string; platform: string },
  ): Promise<{ id: string; name: string; platform: string }> {
    const { id: deviceId, name, platform } = device;
    const res = await this.apiClient.put<{ device: { id: string; name: string; platform: string } }>(
      '/v1/devices/current', { deviceId, name, platform }, as(accessToken),
    );
    return res.device;
  }

  /** @param erased whether the account's keys and messages are gone from this device */
  async logout(erased: boolean, accessToken?: string): Promise<void> {
    await this.apiClient.post('/v1/auth/logout', { erased }, accessToken ? as(accessToken) : undefined);
  }

  async refresh(refreshToken: string): Promise<AppTokens> {
    return this.apiClient.post<AppTokens>('/v1/auth/refresh', { refreshToken }, { skipAuth: true });
  }
}
