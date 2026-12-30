import { BadGatewayException, Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { createReadStream } from 'fs';
import { stat } from 'fs/promises';
import { Readable } from 'stream';
import { APP_CONFIG, AppConfig } from '../config/configuration';
import { Visibility } from '../common/enums';

export interface UploadMeta {
  title: string;
  description: string;
  tags: string[];
  visibility: Visibility;
  /** A 9:16 video of at most 3 minutes. */
  isShort?: boolean;
  categoryId?: string;
}

/** Why connecting a channel did not finish. The Channels page has a sentence for each code. */
export type ConnectErrorCode = 'expired' | 'wrong_browser' | 'missing_permission' | 'no_channel' | 'bad_keys' | 'api_off' | 'google_failed';

export class ConnectError extends Error {
  constructor(
    readonly code: ConnectErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/** Google no longer accepts the saved sign-in: it expired, or the owner removed the app. */
export class ReconnectNeededError extends Error {
  constructor() {
    super('Google sign-in for this channel has expired. Reconnect it on the Channels page, then schedule the video again.');
  }
}

/** The channel has no verified phone number, which YouTube asks for before it takes custom thumbnails. */
export const VERIFY_NEEDED = 'verify';

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const SCOPES = ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly'];

/**
 * YouTube Data API v3 over plain fetch. In "fake" mode nothing leaves the
 * server, so the whole connect-and-upload flow can be demoed without Google.
 *
 * Limits to know: a Google Cloud project may make 100 uploads a day by default,
 * shared by every Vidzzora user. More needs Google's audit.
 */
@Injectable()
export class YoutubeService {
  private readonly logger = new Logger(YoutubeService.name);
  retryMs = 5000;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  get isFake() {
    return this.config.youtube.mode === 'fake';
  }

  /** Live mode without Google keys: the app runs, and connecting explains what is missing. */
  get isConfigured() {
    return this.isFake || Boolean(this.config.youtube.clientId && this.config.youtube.clientSecret);
  }

  authUrl(state: string): string {
    const y = this.config.youtube;
    if (!this.isConfigured) {
      throw new ServiceUnavailableException(
        'YouTube is not set up yet. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to backend/.env, then restart the backend.',
      );
    }
    if (this.isFake) return `${y.redirectUri}?code=fake-code&state=${encodeURIComponent(state)}`;
    const q = new URLSearchParams({
      client_id: y.clientId,
      redirect_uri: y.redirectUri,
      response_type: 'code',
      scope: SCOPES.join(' '),
      access_type: 'offline',
      // Always ask which account, so a user can connect a second channel.
      prompt: 'consent select_account',
      include_granted_scopes: 'true',
      state,
    });
    return `${AUTH_URL}?${q}`;
  }

  /** Swaps the sign-in code for tokens and looks up the signed-in user's channel. */
  async connect(code: string): Promise<{ refreshToken: string; channelId: string; title: string }> {
    if (this.isFake) {
      return { refreshToken: 'fake-refresh', channelId: `UCfake${randomBytes(6).toString('hex')}`, title: 'Demo channel' };
    }
    const tokens = await this.token({ grant_type: 'authorization_code', code, redirect_uri: this.config.youtube.redirectUri });
    // Google lets people untick single permissions on the consent page.
    const granted = (tokens.scope ?? '').split(' ');
    if (SCOPES.some((s) => !granted.includes(s))) throw new ConnectError('missing_permission', 'a permission was not granted');
    if (!tokens.refresh_token) throw new ConnectError('google_failed', 'Google did not return a refresh token');
    const res = await fetch('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    if (!res.ok) {
      const problem = await res.text().catch(() => '');
      if (/accessNotConfigured|SERVICE_DISABLED/.test(problem)) throw new ConnectError('api_off', 'YouTube Data API v3 is not enabled in the Google Cloud project');
      throw new ConnectError('google_failed', `YouTube returned ${res.status} when reading the channel`);
    }
    const body = (await res.json()) as { items?: { id: string; snippet: { title: string } }[] };
    const ch = body.items?.[0];
    if (!ch) throw new ConnectError('no_channel', 'the Google account has no YouTube channel');
    return { refreshToken: tokens.refresh_token, channelId: ch.id, title: ch.snippet.title };
  }

  /** Resumable upload, streamed from disk. Returns the new video id. */
  async upload(refreshToken: string, filePath: string, meta: UploadMeta): Promise<string> {
    if (this.isFake) return `fake${randomBytes(4).toString('hex')}`;
    const size = (await stat(filePath).catch(() => null))?.size;
    if (!size) throw new Error('The video file is missing on this computer. Render the video again.');
    const { access_token } = await this.token({ grant_type: 'refresh_token', refresh_token: refreshToken });
    // Vertical videos up to 3 minutes are Shorts; the tag helps YouTube file them that way.
    const title = (meta.isShort && !/#shorts/i.test(meta.title) ? `${meta.title.slice(0, 91)} #Shorts` : meta.title).slice(0, 100);
    const start = await fetch('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${access_token}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': 'video/mp4',
        'X-Upload-Content-Length': String(size),
      },
      body: JSON.stringify({
        snippet: {
          title,
          description: meta.description.replace(/[<>]/g, '').slice(0, 5000),
          tags: meta.tags.map((t) => t.replace(/[<>,]/g, '').trim()).filter(Boolean).slice(0, 30),
          categoryId: meta.categoryId ?? '24',
        },
        status: { privacyStatus: meta.visibility, selfDeclaredMadeForKids: false, containsSyntheticMedia: true },
      }),
    });
    const location = start.headers.get('location');
    if (!start.ok || !location) throw new BadGatewayException(await this.googleError(start, 'YouTube refused the upload'));
    const put = await fetch(location, {
      method: 'PUT',
      headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(size) },
      body: Readable.toWeb(createReadStream(filePath)) as unknown as RequestInit['body'],
      // Node needs this to send a stream as the request body.
      duplex: 'half',
    } as RequestInit & { duplex: 'half' });
    if (!put.ok) throw new BadGatewayException(await this.googleError(put, 'YouTube upload failed'));
    const video = (await put.json()) as { id: string };
    return video.id;
  }

  /**
   * Puts the video's own thumbnail on YouTube. A refusal never fails the post, so the answer says
   * what went wrong: null when it worked, VERIFY_NEEDED, or a sentence for the owner.
   */
  async sendThumbnail(refreshToken: string, videoId: string, path: string): Promise<string | null> {
    if (this.isFake) return null;
    const size = (await stat(path).catch(() => null))?.size;
    if (!size) return 'The thumbnail file is missing on this computer. Make the video again to get a new one.';
    const { access_token } = await this.token({ grant_type: 'refresh_token', refresh_token: refreshToken });
    let problem = '';
    for (let attempt = 1; attempt <= 3; attempt++) {
      // A video that was just uploaded is sometimes not ready for its thumbnail yet.
      if (attempt > 1) await new Promise((r) => setTimeout(r, this.retryMs));
      const res = await fetch(`https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(videoId)}&uploadType=media`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${access_token}`, 'Content-Type': 'image/png', 'Content-Length': String(size) },
        body: Readable.toWeb(createReadStream(path)) as unknown as RequestInit['body'],
        duplex: 'half',
      } as RequestInit & { duplex: 'half' }).catch((e: Error) => e);
      if (res instanceof Error) {
        problem = 'YouTube could not be reached to send the thumbnail.';
        this.logger.warn(`thumbnail for ${videoId}: ${res.message}`);
        continue;
      }
      if (res.ok) return null;
      const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      const said = body?.error?.message ?? '';
      this.logger.warn(`thumbnail for ${videoId} not set (${res.status}): ${said}`);
      if (res.status === 403 && /custom video thumbnails/i.test(said)) return VERIFY_NEEDED;
      if (res.status === 429) return 'YouTube takes only a few thumbnails a day from this channel. Send it again tomorrow.';
      problem = `YouTube did not take the thumbnail (${res.status}): ${said || 'no reason given'}`;
      if (res.status !== 404 && res.status < 500) break;
    }
    return problem;
  }

  /** Tells Google to forget the sign-in when a channel is disconnected. Never blocks the disconnect. */
  async revoke(refreshToken: string): Promise<void> {
    if (this.isFake) return;
    try {
      const res = await fetch(REVOKE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: refreshToken }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) this.logger.warn(`Google did not cancel the sign-in (${res.status})`);
    } catch (e) {
      this.logger.warn(`Google did not cancel the sign-in: ${(e as Error).message}`);
    }
  }

  /** Turns Google's error body into one plain sentence. */
  private async googleError(res: Response, what: string): Promise<string> {
    const body = (await res.json().catch(() => null)) as { error?: { message?: string; errors?: { reason?: string }[] } } | null;
    const reason = body?.error?.errors?.[0]?.reason ?? '';
    const hints: Record<string, string> = {
      rateLimitExceeded: 'YouTube is getting too many requests from Vidzzora right now; schedule it again later',
      quotaExceeded: "today's YouTube API quota is used up; it resets at midnight Pacific time",
      uploadLimitExceeded: 'this channel has reached its daily upload limit',
      youtubeSignupRequired: 'this Google account has no YouTube channel yet',
      forbidden: 'the channel did not give upload permission; connect it again',
      invalidTitle: 'YouTube did not accept the title',
      invalidDescription: 'YouTube did not accept the description',
      invalidTags: 'YouTube did not accept the tags',
    };
    return `${what} (${res.status}): ${hints[reason] ?? body?.error?.message ?? 'no reason given'}.`;
  }

  private async token(params: Record<string, string>): Promise<{ access_token: string; refresh_token?: string; scope?: string }> {
    const res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: this.config.youtube.clientId,
        client_secret: this.config.youtube.clientSecret,
        ...params,
      }),
    });
    if (!res.ok) {
      const { error } = (await res.json().catch(() => ({}))) as { error?: string };
      this.logger.warn(`Google token endpoint ${res.status} ${error ?? ''}`);
      const connecting = params.grant_type === 'authorization_code';
      if (error === 'invalid_client') {
        if (connecting) throw new ConnectError('bad_keys', 'Google did not accept the client ID or secret');
        throw new BadGatewayException('Google did not accept GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET in backend/.env.');
      }
      if (connecting) throw new ConnectError('google_failed', `Google sign-in failed (${error ?? res.status})`);
      if (error === 'invalid_grant') throw new ReconnectNeededError();
      throw new BadGatewayException(`Google could not be reached to start the upload (${res.status}). Schedule it again in a few minutes.`);
    }
    return res.json() as Promise<{ access_token: string; refresh_token?: string; scope?: string }>;
  }
}
