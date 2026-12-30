import { ForbiddenException, Inject, Injectable, Logger, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { JwtService } from '@nestjs/jwt';
import { randomBytes } from 'crypto';
import { Repository } from 'typeorm';
import { Channel } from './channel.entity';
import { ConnectError, YoutubeService } from './youtube.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { assertOwner } from '../common/utils/ownership';
import { decryptSecret, encryptSecret } from '../common/utils/crypto.util';
import { APP_CONFIG, AppConfig } from '../config/configuration';
import { Platform, Role } from '../common/enums';
import { UpdateChannelDto } from './dto/channel.dto';
import { UsersService } from '../users/users.service';

@Injectable()
export class ChannelsService {
  private readonly logger = new Logger(ChannelsService.name);

  constructor(
    @InjectRepository(Channel) private readonly repo: Repository<Channel>,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly youtube: YoutubeService,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
    private readonly users: UsersService,
  ) {}

  list(user: AuthUser): Promise<Channel[]> {
    return this.repo.find({
      where: { ownerId: user.id },
      order: { connectedAt: 'DESC' },
    });
  }

  async get(id: string, user: AuthUser): Promise<Channel> {
    return assertOwner(await this.repo.findOne({ where: { id } }), user, 'Channel');
  }

  /**
   * The Google sign-in link. `state` is a short-lived signed token naming the user; the
   * nonce inside it also goes to the browser as a cookie and must match on the way back.
   */
  async connectUrl(user: AuthUser): Promise<{ url: string; nonce: string; secure: boolean }> {
    if (user.role === Role.ADMIN) throw new ForbiddenException('The admin account does not post videos. Connect YouTube from a creator account.');
    if (!this.youtube.isFake && !this.config.tokenEncryptionKey) {
      throw new ServiceUnavailableException('Set TOKEN_ENCRYPTION_KEY in backend/.env before connecting a real channel, then restart the backend.');
    }
    const nonce = randomBytes(16).toString('hex');
    const state = await this.jwt.signAsync({ sub: user.id, purpose: 'youtube-connect', nonce }, { expiresIn: '10m' });
    return { url: this.youtube.authUrl(state), nonce, secure: this.config.youtube.redirectUri.startsWith('https:') };
  }

  /**
   * Google redirects here after sign-in. Returns where to send the browser next. Every
   * problem goes back to the Channels page as a short code, which the page explains.
   */
  async handleCallback(code: string | undefined, state: string | undefined, error?: string, nonce?: string): Promise<string> {
    const back = `${this.config.corsOrigin.split(',')[0]}/channels`;
    if (error || !code || !state) return `${back}?error=${encodeURIComponent(error ?? 'missing_code')}`;
    try {
      await this.saveConnection(code, await this.userFromState(state, nonce));
      return `${back}?connected=1`;
    } catch (e) {
      this.logger.warn(`connecting a channel failed: ${(e as Error).message}`);
      return `${back}?error=${e instanceof ConnectError ? e.code : 'failed'}`;
    }
  }

  private async userFromState(state: string, nonce: string | undefined): Promise<string> {
    const payload = await this.jwt
      .verifyAsync<{ sub: string; purpose: string; nonce: string }>(state)
      .catch(() => null);
    if (!payload || payload.purpose !== 'youtube-connect') throw new ConnectError('expired', 'the sign-in link has expired');
    if (!nonce || payload.nonce !== nonce) throw new ConnectError('wrong_browser', 'the sign-in was started in another browser');
    return payload.sub;
  }

  private async saveConnection(code: string, userId: string): Promise<void> {
    const owner = await this.users.findById(userId);
    if (!owner.isActive) throw new Error('the account is switched off');
    const { refreshToken, channelId, title } = await this.youtube.connect(code);
    const encrypted = this.encrypt(refreshToken);
    let channel = await this.repo.findOne({ where: { ownerId: userId, platform: Platform.YOUTUBE, externalId: channelId } });
    const isNew = !channel;
    channel = this.repo.create({ ...(channel ?? {}), ownerId: userId, platform: Platform.YOUTUBE, externalId: channelId, title, encryptedRefreshToken: encrypted, needsReconnect: false });
    channel = await this.repo.save(channel);
    await this.audit.record(
      { id: owner.id, email: owner.email, role: owner.role },
      isNew ? 'CHANNEL_CONNECTED' : 'CHANNEL_RECONNECTED',
      'Channel',
      channel.id,
      { title, externalId: channelId },
    );
  }

  async update(id: string, dto: UpdateChannelDto, user: AuthUser): Promise<Channel> {
    const ch = await this.get(id, user);
    Object.assign(ch, Object.fromEntries(Object.entries(dto).filter(([, v]) => v !== undefined)));
    const saved = await this.repo.save(ch);
    await this.audit.record(user, 'CHANNEL_UPDATED', 'Channel', id, { changes: dto });
    return saved;
  }

  async remove(id: string, user: AuthUser): Promise<void> {
    const ch = await this.get(id, user);
    const token = await this.refreshTokenFor(id, user.id).catch(() => null);
    await this.repo.delete({ id });
    // Google cancels access for the whole app, so keep it while another user has the same channel.
    if (token && !(await this.repo.exist({ where: { platform: ch.platform, externalId: ch.externalId } }))) await this.youtube.revoke(token);
    await this.audit.record(user, 'CHANNEL_DISCONNECTED', 'Channel', id, { title: ch.title });
  }

  /** For the uploader, when Google no longer accepts the saved sign-in. */
  async markNeedsReconnect(channelId: string): Promise<void> {
    await this.repo.update({ id: channelId }, { needsReconnect: true });
  }

  /** For the uploader only. The owner is part of the search, so nobody's video can ever use another person's channel. */
  async refreshTokenFor(channelId: string, ownerId: string): Promise<string> {
    const ch = await this.repo
      .createQueryBuilder('c')
      .addSelect('c.encryptedRefreshToken')
      .where('c.id = :id AND c.ownerId = :ownerId', { id: channelId, ownerId })
      .getOne();
    if (!ch?.encryptedRefreshToken) throw new UnauthorizedException('This channel needs to be connected again.');
    return this.config.tokenEncryptionKey ? decryptSecret(ch.encryptedRefreshToken, this.config.tokenEncryptionKey) : ch.encryptedRefreshToken;
  }

  private encrypt(token: string): string {
    if (!this.config.tokenEncryptionKey) {
      if (!this.youtube.isFake) throw new Error('Set TOKEN_ENCRYPTION_KEY before connecting real channels.');
      return token;
    }
    return encryptSecret(token, this.config.tokenEncryptionKey);
  }
}
