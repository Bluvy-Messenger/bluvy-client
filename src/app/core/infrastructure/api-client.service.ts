import { Injectable, inject, signal } from '@angular/core';
import {
  HttpBackend,
  HttpClient,
  HttpHeaders,
  HttpParams,
  HttpErrorResponse,
} from '@angular/common/http';
import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { isTauri } from '@tauri-apps/api/core';
import { fetch as tauriFetch } from '@tauri-apps/plugin-http';
import { Subject, firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { TokenRepository } from './token.repository';

export interface ApiHttpOptions {
  headers?:  Record<string, string>;
  params?:   Record<string, string>;
  skipAuth?: boolean;
}

@Injectable({ providedIn: 'root' })
export class ApiClientService {
  private readonly http   = new HttpClient(inject(HttpBackend));
  private readonly tokens = inject(TokenRepository);

  /** The active account's session is over. deviceRevoked: disconnected from elsewhere, its data must go. */
  readonly sessionEnded$ = new Subject<{ did: string | null; deviceRevoked: boolean }>();

  /** The server lost its access to the account's PDS: only signing in again gives it back. */
  readonly pdsAccessLost = signal(false);

  private refreshing: Promise<boolean> | null = null;

  async get<T = unknown>(path: string, options?: ApiHttpOptions): Promise<T> {
    return this.request<T>('GET', path, undefined, options);
  }

  async post<T = unknown>(path: string, body?: unknown, options?: ApiHttpOptions): Promise<T> {
    return this.request<T>('POST', path, body, options);
  }

  async put<T = unknown>(path: string, body?: unknown, options?: ApiHttpOptions): Promise<T> {
    return this.request<T>('PUT', path, body, options);
  }

  async patch<T = unknown>(path: string, body?: unknown, options?: ApiHttpOptions): Promise<T> {
    return this.request<T>('PATCH', path, body, options);
  }

  async delete<T = unknown>(path: string, options?: ApiHttpOptions): Promise<T> {
    return this.request<T>('DELETE', path, undefined, options);
  }

  // Fetches a binary response (e.g. a proxied image) as a Blob, with the same
  // auth-header handling as the JSON methods. A plain <img src> can't attach
  // a Bearer token, so binary resources behind authenticate must go through here.
  async getBlob(path: string, options?: ApiHttpOptions): Promise<Blob> {
    const url = this.buildUrl(path);
    return this.withSession(options, headers => isTauri()
      ? this.sendTauri('GET', url, undefined, headers, options?.params).then(response => response.blob())
      : Capacitor.isNativePlatform()
      ? this.sendNativeBlob(url, headers, options?.params)
      : this.sendWebBlob(url, headers, options?.params));
  }

  private async request<T>(
    method:   string,
    path:     string,
    body?:    unknown,
    options?: ApiHttpOptions,
  ): Promise<T> {
    const url = this.buildUrl(path);
    return this.withSession(options, headers => this.send<T>(method, url, body, headers, options?.params));
  }

  private async withSession<T>(
    options: ApiHttpOptions | undefined,
    send:    (headers: Record<string, string>) => Promise<T>,
  ): Promise<T> {
    const headers = await this.buildHeaders(options);

    try {
      return await send(headers);
    } catch (initialErr) {
      let err = initialErr;

      // Transient transport failure (timeout, DNS/connection not yet
      // stable — plausible seconds into an Android cold start): retry once
      // after a short delay before falling into the 401/refresh handling
      // below, which only knows how to deal with completed HTTP responses.
      if (this.isTransient(err)) {
        await new Promise(resolve => setTimeout(resolve, 500));
        try {
          return await send(headers);
        } catch (retryErr) {
          err = retryErr;
        }
        // One form for every failure on the way, whatever sent the request: bluvy-crypto knows it by its status.
        if (!(err instanceof HttpErrorResponse)) err = new HttpErrorResponse({ status: 0, error: err });
      }

      if (ApiClientService.errorCode(err) === 'PDS_ACCESS_REQUIRED') this.pdsAccessLost.set(true);
      if (options?.skipAuth || !this.is401(err)) throw err;

      const refreshed = await this.ensureRefresh();
      if (!refreshed) throw err;

      return send(await this.buildHeaders(options));
    }
  }

  // HttpErrorResponse is only constructed here for a *completed* non-2xx
  // response (see sendNative/sendWeb) — a genuine network/timeout/transport
  // failure never produces one, so its absence (or a web status of 0) is a
  // reliable signal that the request never actually reached the server.
  private isTransient(err: unknown): boolean {
    return !(err instanceof HttpErrorResponse) || err.status === 0;
  }

  private buildUrl(path: string): string {
    if (path.startsWith('http://') || path.startsWith('https://')) return path;
    // The Tauri app asks from Rust, which has no page address to complete a path with.
    return `${environment.apiUrl || (isTauri() ? environment.webUrl : '')}${path}`;
  }

  private async buildHeaders(options?: ApiHttpOptions): Promise<Record<string, string>> {
    const headers: Record<string, string> = { ...options?.headers };
    if (!options?.skipAuth) {
      const token = await this.tokens.getAccessToken();
      if (token) headers['Authorization'] = `Bearer ${token}`;
    }
    return headers;
  }

  private send<T>(
    method:  string,
    url:     string,
    body:    unknown,
    headers: Record<string, string>,
    params?: Record<string, string>,
  ): Promise<T> {
    if (isTauri()) return this.sendTauri(method, url, body, headers, params).then(ApiClientService.parsed) as Promise<T>;
    return Capacitor.isNativePlatform()
      ? this.sendNative<T>(method, url, body, headers, params)
      : this.sendWeb<T>(method, url, body, headers, params);
  }

  private sendWeb<T>(
    method:  string,
    url:     string,
    body:    unknown,
    headers: Record<string, string>,
    params?: Record<string, string>,
  ): Promise<T> {
    const httpHeaders = new HttpHeaders(
      body !== undefined
        ? { 'Content-Type': 'application/json', ...headers }
        : headers,
    );
    let httpParams = new HttpParams();
    if (params) {
      Object.entries(params).forEach(([k, v]) => { httpParams = httpParams.set(k, v); });
    }
    const opts = { headers: httpHeaders, params: httpParams };

    switch (method) {
      case 'GET':    return firstValueFrom(this.http.get<T>(url, opts).pipe(timeout(15_000)));
      case 'POST':   return firstValueFrom(this.http.post<T>(url, body ?? null, opts).pipe(timeout(15_000)));
      case 'PUT':    return firstValueFrom(this.http.put<T>(url, body ?? null, opts).pipe(timeout(15_000)));
      case 'PATCH':  return firstValueFrom(this.http.patch<T>(url, body ?? null, opts).pipe(timeout(15_000)));
      case 'DELETE': return firstValueFrom(this.http.delete<T>(url, opts).pipe(timeout(15_000)));
      default:       throw new Error(`Unsupported HTTP method: ${method}`);
    }
  }

  private async sendNative<T>(
    method:  string,
    url:     string,
    body:    unknown,
    headers: Record<string, string>,
    params?: Record<string, string>,
  ): Promise<T> {
    const response = await CapacitorHttp.request({
      method,
      url,
      data:    body,
      headers: body !== undefined
        ? { 'Content-Type': 'application/json', ...headers }
        : headers,
      params,
      connectTimeout: 15_000,
      readTimeout:    15_000,
    });
    if (response.status < 200 || response.status >= 300) {
      throw new HttpErrorResponse({ url, status: response.status, error: response.data });
    }
    return response.data as T;
  }

  /** Asked from Rust: no other origin to allow on the server. */
  private async sendTauri(
    method:  string,
    url:     string,
    body:    unknown,
    headers: Record<string, string>,
    params?: Record<string, string>,
  ): Promise<Response> {
    const query = params ? `${url.includes('?') ? '&' : '?'}${new URLSearchParams(params)}` : '';
    const response = await tauriFetch(url + query, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json', ...headers } : headers,
      body:    body !== undefined ? JSON.stringify(body) : undefined,
      signal:  AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      throw new HttpErrorResponse({ url, status: response.status, error: await ApiClientService.parsed(response) });
    }
    return response;
  }

  /** The answer's JSON, null without one, or its text. */
  private static async parsed(response: Response): Promise<unknown> {
    const text = await response.text();
    try {
      return text ? JSON.parse(text) : null;
    } catch {
      return text;
    }
  }

  private sendWebBlob(
    url:     string,
    headers: Record<string, string>,
    params?: Record<string, string>,
  ): Promise<Blob> {
    const httpHeaders = new HttpHeaders(headers);
    let httpParams = new HttpParams();
    if (params) {
      Object.entries(params).forEach(([k, v]) => { httpParams = httpParams.set(k, v); });
    }
    return firstValueFrom(
      this.http
        .get(url, { headers: httpHeaders, params: httpParams, responseType: 'blob' })
        .pipe(timeout(15_000)),
    );
  }

  private async sendNativeBlob(
    url:     string,
    headers: Record<string, string>,
    params?: Record<string, string>,
  ): Promise<Blob> {
    const response = await CapacitorHttp.request({
      method:         'GET',
      url,
      headers,
      params,
      responseType:   'blob',
      connectTimeout: 15_000,
      readTimeout:    15_000,
    });
    if (response.status < 200 || response.status >= 300) {
      throw new HttpErrorResponse({ url, status: response.status, error: response.data });
    }
    // Native layer base64-encodes binary responses over the JSON bridge.
    const contentType = response.headers['Content-Type'] ?? response.headers['content-type'] ?? 'application/octet-stream';
    const binary = atob(response.data as string);
    const bytes  = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: contentType });
  }

  static errorCode(err: unknown): string | null {
    return err instanceof HttpErrorResponse ? err.error?.error?.code ?? null : null;
  }

  private is401(err: unknown): boolean {
    return err instanceof HttpErrorResponse && err.status === 401;
  }

  // Shared by every caller in the app: of two refreshes at once, the second
  // would come with a token the first has just replaced.
  ensureRefresh(): Promise<boolean> {
    if (this.refreshing) return this.refreshing;
    this.refreshing = this.doRefresh().finally(() => { this.refreshing = null; });
    return this.refreshing;
  }

  private async doRefresh(): Promise<boolean> {
    const did = await this.tokens.getActiveDid();
    const refreshToken = await this.tokens.getRefreshToken();
    if (!refreshToken) {
      this.sessionEnded$.next({ did, deviceRevoked: false });
      return false;
    }
    try {
      const resp = await this.send<{ accessToken: string; refreshToken: string }>(
        'POST',
        this.buildUrl('/v1/auth/refresh'),
        { refreshToken },
        { 'Content-Type': 'application/json' },
      );
      await this.tokens.setAccessToken(resp.accessToken, did ?? undefined);
      await this.tokens.setRefreshToken(resp.refreshToken, did ?? undefined);
      return true;
    } catch (err) {
      // Only the server's refusal ends the session, not a failure to reach it.
      if (this.is401(err)) {
        this.sessionEnded$.next({ did, deviceRevoked: ApiClientService.errorCode(err) === 'DEVICE_REVOKED' });
      }
      return false;
    }
  }
}
