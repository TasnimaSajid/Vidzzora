import { BadRequestException, ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { JwtService } from '@nestjs/jwt';
import { Repository } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { Role } from '../common/enums';
import { decryptSecret, encryptSecret } from '../common/utils/crypto.util';
import { APP_CONFIG, AppConfig } from '../config/configuration';
import { ENGINE_CLIENT, EngineClient } from '../render/engine/engine-client';
import { CloudflareClient, CloudflareTokens, LoginEnded } from './cloudflare.client';
import { ImageAccount, ImageAccountMethod } from './image-account.entity';

export interface ImageAccountView {
  connected: boolean;
  method: ImageAccountMethod | null;
  accountName: string | null;
  needsReconnect: boolean;
  /** Whether "Log in with Cloudflare" is set up on this server. */
  loginAvailable: boolean;
  /** Creators must connect an account before pictures are made. Admins may use the app's own. */
  required: boolean;
  /** Styles that need no account, because the engine draws their pictures itself. */
  drawnBrands: string[];
}

/** A login is renewed when it has less than this left, so a picture never starts on a dying token. */
const RENEW_BEFORE_MS = 10 * 60_000;
const RETRY_AFTER_MS = 60_000;
const RECONNECT = 'Your Cloudflare login has ended. Connect it again on the Images page.';
const CONNECT_FIRST = "Connect your free Cloudflare account on the Images page first. Your videos' pictures are made with it.";
/** Brands with `renderer: slides` in engine/brands: every picture is drawn by the engine, none by Cloudflare. */
const DRAWN_BRANDS = ['code-explainers'];

/** The user has to connect Cloudflare, or connect it again. Nothing is wrong with the video, so autopilot waits for it. */
export class ImageAccountNeeded extends ConflictException {
  constructor(message: string) {
    super({ message, details: { problem: 'image_account' } });
  }
}

@Injectable()
export class ImageAccountService {
  private readonly logger = new Logger(ImageAccountService.name);
  /** Access tokens live here only, never in the database. */
  private readonly access = new Map<string, { token: string; expiresAt: number }>();
  /** One renewal per user at a time: using a refresh token twice can end the login. */
  private readonly renewing = new Map<string, Promise<string>>();
  /** When the engine needs a user's token again, for keepFresh. */
  private readonly sendAgainAt = new Map<string, number>();

  constructor(
    @InjectRepository(ImageAccount) private readonly repo: Repository<ImageAccount>,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(ENGINE_CLIENT) private readonly engine: EngineClient,
    private readonly cloudflare: CloudflareClient,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
  ) {}

  async view(user: AuthUser): Promise<ImageAccountView> {
    const a = await this.repo.findOne({ where: { userId: user.id } });
    return {
      connected: Boolean(a),
      method: a?.method ?? null,
      accountName: a?.accountName ?? null,
      needsReconnect: a?.needsReconnect ?? false,
      loginAvailable: this.cloudflare.loginAvailable,
      required: user.role !== Role.ADMIN,
      drawnBrands: DRAWN_BRANDS,
    };
  }

  /** The Cloudflare login link. `state` is a short-lived signed token naming the user. */
  async loginUrl(user: AuthUser): Promise<{ url: string }> {
    if (!this.cloudflare.loginAvailable) throw new ConflictException('Logging in with Cloudflare is not set up on this server yet. Paste an account ID and token instead.');
    const state = await this.jwt.signAsync({ sub: user.id, purpose: 'cloudflare-connect' }, { expiresIn: '10m' });
    return { url: this.cloudflare.authUrl(state) };
  }

  /**
   * Finishes a login. Cloudflare sends the browser back to the Images page, which calls this as
   * the signed-in user, so a link started by someone else cannot attach an account to them.
   */
  async finishLogin(code: string, state: string, user: AuthUser): Promise<ImageAccountView> {
    const claims = await this.jwt.verifyAsync<{ sub: string; purpose: string }>(state).catch(() => null);
    if (claims?.purpose !== 'cloudflare-connect' || claims.sub !== user.id) {
      throw new BadRequestException('This Cloudflare login has expired or was started by another user. Start it again.');
    }
    let tokens: CloudflareTokens;
    try {
      tokens = await this.cloudflare.exchangeCode(code);
    } catch (e) {
      if (e instanceof LoginEnded) throw new BadRequestException('This Cloudflare login was already used or took too long. Start it again.');
      throw e;
    }
    if (!tokens.refreshToken) throw new BadRequestException('Cloudflare sent no renewable login. Turn on the "Refresh Token" grant type for the OAuth client.');
    const accounts = await this.cloudflare.accounts(tokens.accessToken);
    if (accounts.length !== 1) {
      await this.cloudflare.revoke(tokens.refreshToken);
      throw new BadRequestException(accounts.length ? 'Choose just one Cloudflare account when you log in, so it is clear whose allowance is used.' : 'Cloudflare shared no account. Log in again and choose one.');
    }
    await this.cloudflare.assertWorkersAi(accounts[0].id, tokens.accessToken);
    await this.save(user, 'login', accounts[0], tokens.refreshToken);
    this.access.set(user.id, { token: tokens.accessToken, expiresAt: tokens.expiresAt });
    return this.view(user);
  }

  async saveToken(accountId: string, token: string, user: AuthUser): Promise<ImageAccountView> {
    await this.cloudflare.assertWorkersAi(accountId, token);
    await this.save(user, 'token', { id: accountId, name: `Account ending in ${accountId.slice(-4)}` }, token);
    return this.view(user);
  }

  async disconnect(user: AuthUser): Promise<void> {
    const a = await this.withSecret(user.id);
    if (!a) return;
    await this.repo.delete({ userId: user.id });
    this.forget(user.id);
    await this.engine.setImageAccount(user.id, null).catch((e) => this.logger.warn(`engine kept an image account until its next restart: ${(e as Error).message}`));
    if (a.method === 'login') {
      try {
        await this.cloudflare.revoke(this.decrypt(a));
      } catch {
        /* the saved login can no longer be read, so there is nothing to revoke */
      }
    }
    await this.audit.record(user, 'IMAGE_ACCOUNT_DISCONNECTED', 'ImageAccount', user.id, { method: a.method });
  }

  /** Gives the engine the owner's own account before it makes pictures. False: they use the shared one. */
  async sendToEngine(userId: string): Promise<boolean> {
    const a = await this.withSecret(userId);
    if (!a) {
      this.sendAgainAt.set(userId, Infinity);
      return false;
    }
    if (a.needsReconnect) throw new ImageAccountNeeded(RECONNECT);
    const token = a.method === 'token' ? this.decrypt(a) : await this.accessToken(a);
    await this.engine.setImageAccount(userId, { accountId: a.accountId, token });
    this.sendAgainAt.set(userId, a.method === 'token' ? Infinity : this.access.get(userId)!.expiresAt - RENEW_BEFORE_MS);
    return true;
  }

  /**
   * Before any picture of a video is made: hands the engine its owner's account, and refuses when a
   * creator has none, so nobody spends the app's own allowance. True: the owner's account is used.
   */
  async prepare(ownerId: string, brandId: string, user: AuthUser): Promise<boolean> {
    if (DRAWN_BRANDS.includes(brandId)) return false;
    const own = await this.sendToEngine(ownerId);
    if (!own && user.role !== Role.ADMIN) throw new ImageAccountNeeded(CONNECT_FIRST);
    return own;
  }

  /** Called while renders run: a login lasts about an hour, and a render in the queue can take longer. */
  async keepFresh(userIds: string[]): Promise<void> {
    for (const id of userIds) {
      if ((this.sendAgainAt.get(id) ?? 0) > Date.now()) continue;
      // Set first, so a failure is tried again in a minute and not at every poll.
      this.sendAgainAt.set(id, Date.now() + RETRY_AFTER_MS);
      await this.sendToEngine(id).catch((e) => this.logger.warn(`Cloudflare login not renewed: ${(e as Error).message}`));
    }
  }

  private async accessToken(a: ImageAccount): Promise<string> {
    const have = this.access.get(a.userId);
    if (have && have.expiresAt - RENEW_BEFORE_MS > Date.now()) return have.token;
    let job = this.renewing.get(a.userId);
    if (!job) {
      job = this.renew(a.userId).finally(() => this.renewing.delete(a.userId));
      this.renewing.set(a.userId, job);
    }
    return job;
  }

  private async renew(userId: string): Promise<string> {
    // Read again: another renewal may have replaced the refresh token since `a` was loaded.
    const a = await this.withSecret(userId);
    if (!a) throw new ImageAccountNeeded(RECONNECT);
    try {
      const t = await this.cloudflare.renew(this.decrypt(a));
      if (t.refreshToken) await this.repo.update({ userId }, { encryptedSecret: this.encrypt(t.refreshToken) });
      this.access.set(userId, { token: t.accessToken, expiresAt: t.expiresAt });
      return t.accessToken;
    } catch (e) {
      if (!(e instanceof LoginEnded)) throw e;
      await this.repo.update({ userId }, { needsReconnect: true });
      throw new ImageAccountNeeded(RECONNECT);
    }
  }

  private async save(user: AuthUser, method: ImageAccountMethod, account: { id: string; name: string }, secret: string) {
    this.forget(user.id);
    await this.repo.save(
      this.repo.create({ userId: user.id, method, accountId: account.id, accountName: account.name.slice(0, 120), encryptedSecret: this.encrypt(secret), needsReconnect: false }),
    );
    await this.audit.record(user, 'IMAGE_ACCOUNT_CONNECTED', 'ImageAccount', user.id, { method, accountName: account.name.slice(0, 120) });
  }

  private forget(userId: string) {
    this.access.delete(userId);
    this.sendAgainAt.delete(userId);
  }

  private withSecret(userId: string): Promise<ImageAccount | null> {
    return this.repo.createQueryBuilder('a').addSelect('a.encryptedSecret').where('a.userId = :id', { id: userId }).getOne();
  }

  private encrypt(secret: string): string {
    if (!this.config.tokenEncryptionKey) throw new ConflictException('Set TOKEN_ENCRYPTION_KEY in backend/.env before connecting Cloudflare accounts.');
    return encryptSecret(secret, this.config.tokenEncryptionKey);
  }

  private decrypt(a: ImageAccount): string {
    try {
      return decryptSecret(a.encryptedSecret, this.config.tokenEncryptionKey);
    } catch {
      throw new ImageAccountNeeded('Your saved Cloudflare account can no longer be read. Connect it again on the Images page.');
    }
  }
}
