import { BadGatewayException, BadRequestException, Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../config/configuration';

const AUTH_URL = 'https://dash.cloudflare.com/oauth2/auth';
const TOKEN_URL = 'https://dash.cloudflare.com/oauth2/token';
const REVOKE_URL = 'https://dash.cloudflare.com/oauth2/revoke';
const API = 'https://api.cloudflare.com/client/v4';

export interface CloudflareTokens {
  accessToken: string;
  /** Cloudflare may send a new one at each renewal; the old one then stops working. */
  refreshToken: string | null;
  expiresAt: number;
}

/** Cloudflare says the login itself is over: revoked, expired or already used. */
export class LoginEnded extends Error {}

/** The calls Vidzzora makes to Cloudflare for a user's own account. Tokens are never logged. */
@Injectable()
export class CloudflareClient {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  get loginAvailable(): boolean {
    return Boolean(this.config.cloudflare.clientId && this.config.cloudflare.clientSecret);
  }

  authUrl(state: string): string {
    const c = this.config.cloudflare;
    const q = new URLSearchParams({ response_type: 'code', client_id: c.clientId, redirect_uri: c.redirectUri, scope: c.scopes, state });
    return `${AUTH_URL}?${q}`;
  }

  exchangeCode(code: string): Promise<CloudflareTokens> {
    return this.token({ grant_type: 'authorization_code', code, redirect_uri: this.config.cloudflare.redirectUri });
  }

  renew(refreshToken: string): Promise<CloudflareTokens> {
    return this.token({ grant_type: 'refresh_token', refresh_token: refreshToken });
  }

  /** Best effort: the user can also remove the app in their Cloudflare profile. */
  async revoke(refreshToken: string): Promise<void> {
    await this.send(REVOKE_URL, this.form({ token: refreshToken })).catch(() => undefined);
  }

  /** The accounts the user let the app use. */
  async accounts(accessToken: string): Promise<{ id: string; name: string }[]> {
    const res = await this.send(`${API}/accounts?per_page=50`, { headers: { Authorization: `Bearer ${accessToken}` } });
    if (!res.ok) throw new BadGatewayException(`Cloudflare did not list your accounts (${res.status}). Try again.`);
    return ((await res.json()) as { result?: { id: string; name: string }[] }).result ?? [];
  }

  /** Checks that a token may use Workers AI on this account. Lists models, so it uses none of the allowance. */
  async assertWorkersAi(accountId: string, token: string): Promise<void> {
    const res = await this.send(`${API}/accounts/${accountId}/ai/models/search?per_page=1`, { headers: { Authorization: `Bearer ${token}` } });
    if (res.ok) return;
    if (res.status < 500 && res.status !== 429) {
      throw new BadRequestException('Cloudflare did not accept this account ID and token. Check that the ID is right and that the token was made with "Create a Workers AI API Token".');
    }
    throw new BadGatewayException(`Cloudflare answered ${res.status}. Try again in a minute.`);
  }

  private form(fields: Record<string, string>): RequestInit {
    const c = this.config.cloudflare;
    const basic = Buffer.from(`${encodeURIComponent(c.clientId)}:${encodeURIComponent(c.clientSecret)}`).toString('base64');
    return { method: 'POST', headers: { Authorization: `Basic ${basic}` }, body: new URLSearchParams(fields) };
  }

  private async token(fields: Record<string, string>): Promise<CloudflareTokens> {
    const res = await this.send(TOKEN_URL, this.form(fields));
    const body = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; error?: string };
    if (body.error === 'invalid_grant') throw new LoginEnded('Cloudflare ended this login.');
    if (!res.ok || !body.access_token) throw new BadGatewayException(`Cloudflare did not finish the login (${body.error ?? res.status}).`);
    return { accessToken: body.access_token, refreshToken: body.refresh_token ?? null, expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000 };
  }

  private async send(url: string, init: RequestInit): Promise<Response> {
    try {
      return await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) });
    } catch (e) {
      throw new ServiceUnavailableException(`Could not reach Cloudflare. Check the internet connection. (${(e as Error).message})`);
    }
  }
}
