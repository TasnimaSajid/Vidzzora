import { ForbiddenException, Inject, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { RateLimiter } from '../common/guards/rate-limiter';
import { isStarterPassword } from '../common/starter-accounts';
import { APP_CONFIG, AppConfig } from '../config/configuration';
import { BCRYPT_ROUNDS, UsersService } from '../users/users.service';
import { EmailLinksService } from './email-links.service';
import { RegisterDto } from './dto/register.dto';
import { SettingsService } from '../settings/settings.service';
import { LoginDto } from './dto/login.dto';
import { User } from '../users/user.entity';

export interface LoginResult {
  accessToken: string;
  user: Pick<User, 'id' | 'name' | 'email' | 'role'>;
}

const QUARTER_HOUR = 15 * 60;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  /** Compared when there is no such account, so the time an answer takes does not tell which emails exist. */
  private readonly nobody = bcrypt.hash('nobody', BCRYPT_ROUNDS);

  constructor(
    private readonly users: UsersService,
    private readonly jwt: JwtService,
    private readonly settings: SettingsService,
    private readonly limiter: RateLimiter,
    private readonly links: EmailLinksService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** `needsConfirmation`: the person must open the link in their email before the first login. */
  async register(dto: RegisterDto): Promise<User & { needsConfirmation: boolean }> {
    if (!(await this.settings.view()).signupsOpen) throw new ForbiddenException('New sign-ups are closed right now.');
    // Public sign-up always makes a Creator. Admins are promoted by another admin.
    const user = await this.users.create(dto.name, dto.email, dto.password);
    const needsConfirmation = this.links.mustConfirm(user);
    if (needsConfirmation) await this.links.sendConfirmation(user.email);
    return { ...user, needsConfirmation };
  }

  async login(dto: LoginDto, ip: string): Promise<LoginResult> {
    const email = dto.email.trim().toLowerCase();
    // Counted before the password is checked, so many guesses at the same moment are stopped too.
    const tries: [string, number, number][] = [
      [`login:${ip}:${email}`, 10, QUARTER_HOUR],
      [`login:${ip}`, 100, QUARTER_HOUR],
      [`login:${email}`, 100, 4 * QUARTER_HOUR],
    ];
    for (const [key, max, windowSec] of tries) this.limiter.take(key, max, windowSec);
    const user = await this.users.findForLogin(email);
    const matches = await bcrypt.compare(dto.password, user?.passwordHash ?? (await this.nobody));
    if (!user || !user.isActive || !matches) throw new UnauthorizedException('Email or password is incorrect.');
    for (const [key] of tries) this.limiter.giveBack(key);
    if (isStarterPassword(dto.password)) {
      if (this.config.production) {
        throw new ForbiddenException('This account still has its sample password, which is public. The site owner can set a new one with: npm run set-password');
      }
      this.logger.warn(`${user.email} still has its sample password. Change it before Vidzzora goes online.`);
    }
    if (this.links.mustConfirm(user)) {
      throw new ForbiddenException({ message: 'Confirm your email first. Open the link we sent you, or ask for a new one.', details: { code: 'EMAIL_NOT_CONFIRMED' } });
    }
    const accessToken = await this.jwt.signAsync({
      sub: user.id,
      email: user.email,
      role: user.role,
      tv: user.tokenVersion,
    });
    return { accessToken, user: { id: user.id, name: user.name, email: user.email, role: user.role } };
  }

  logout(userId: string): Promise<void> {
    return this.users.bumpTokenVersion(userId);
  }
}
