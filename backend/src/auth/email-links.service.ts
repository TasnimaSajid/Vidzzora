import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { AuditService } from '../audit/audit.service';
import { RateLimiter } from '../common/guards/rate-limiter';
import { APP_CONFIG, AppConfig } from '../config/configuration';
import { MailService } from '../mail/mail.service';
import { User } from '../users/user.entity';
import { UsersService } from '../users/users.service';

type Purpose = 'reset-password' | 'confirm-email';
interface LinkPayload {
  sub: string;
  purpose: string;
  /** The account's token version. Setting a password raises it, so a reset link works once. */
  tv: number;
}

const HOUR = 3600;

/** "Confirm your email" and "forgot my password": signed links, sent to the address they are about. */
@Injectable()
export class EmailLinksService {
  constructor(
    private readonly users: UsersService,
    private readonly jwt: JwtService,
    private readonly mail: MailService,
    private readonly limiter: RateLimiter,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** Without an email service nobody could confirm, so then it is not asked for. */
  mustConfirm(user: User): boolean {
    return this.mail.isOn && !user.emailConfirmedAt;
  }

  /** The answer is the same whether or not the account exists. */
  async sendReset(email: string): Promise<void> {
    const user = await this.accountFor(email);
    if (!user) return;
    this.mail.send({
      to: user.email,
      subject: 'Set a new Vidzzora password',
      before: `Hello ${user.name},\n\nSomeone asked for a new password for your Vidzzora account. Open this link within one hour to choose one:`,
      link: await this.link('reset-password', user, '1h'),
      after: 'If this was not you, ignore this email. Your password stays as it is.',
    });
  }

  async sendConfirmation(email: string): Promise<void> {
    const user = await this.accountFor(email);
    if (!user || !this.mustConfirm(user)) return;
    this.mail.send({
      to: user.email,
      subject: 'Confirm your email for Vidzzora',
      before: `Hello ${user.name},\n\nOpen this link within 24 hours to confirm your email and start using Vidzzora:`,
      link: await this.link('confirm-email', user, '24h'),
      after: 'If you did not create a Vidzzora account, ignore this email.',
    });
  }

  async reset(token: string, password: string): Promise<void> {
    const user = await this.userFrom(token, 'reset-password');
    // The link came by email, so it proves the address too.
    await this.users.setPassword(user.id, password, { confirmsEmail: true });
    await this.audit.record({ id: user.id, email: user.email, role: user.role }, 'PASSWORD_RESET', 'User', user.id);
  }

  async confirm(token: string): Promise<void> {
    const user = await this.userFrom(token, 'confirm-email');
    if (user.emailConfirmedAt) return;
    await this.users.confirmEmail(user.id);
    await this.audit.record({ id: user.id, email: user.email, role: user.role }, 'EMAIL_CONFIRMED', 'User', user.id);
  }

  private async accountFor(email: string): Promise<User | null> {
    const address = email.trim().toLowerCase();
    // Nobody's inbox can be flooded, whichever address the requests come from.
    this.limiter.take(`mail:${address}`, 5, HOUR);
    const user = await this.users.findForLogin(address);
    return user?.isActive ? user : null;
  }

  /** After "#", so the browser never sends the token to a server or to another site. */
  private async link(purpose: Purpose, user: User, expiresIn: '1h' | '24h'): Promise<string> {
    const token = await this.jwt.signAsync({ sub: user.id, purpose, tv: user.tokenVersion } satisfies LinkPayload, { expiresIn });
    return `${this.config.corsOrigin.split(',')[0]}/${purpose}#${token}`;
  }

  private async userFrom(token: string, purpose: Purpose): Promise<User> {
    const payload = await this.jwt.verifyAsync<LinkPayload>(token).catch(() => null);
    const user = payload?.purpose === purpose ? await this.users.findWithSecrets(payload.sub) : null;
    if (!user?.isActive || user.tokenVersion !== payload!.tv) throw new BadRequestException('This link has expired or was already used. Ask for a new one.');
    return user;
  }
}
