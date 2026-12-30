import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { APP_CONFIG, AppConfig } from '../config/configuration';
import { UsersService } from '../users/users.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { Role } from '../common/enums';

interface JwtPayload {
  sub: string;
  email: string;
  role: Role;
  tv: number;
  /** Set on links and sign-in states, which are signed with the same secret but are not logins. */
  purpose?: string;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    @Inject(APP_CONFIG) config: AppConfig,
    private readonly users: UsersService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.jwt.secret,
      algorithms: ['HS256'],
    });
  }

  /** Rejects tokens issued before a logout, a role change or a deactivation. */
  async validate(payload: JwtPayload): Promise<AuthUser> {
    if (payload.purpose) throw new UnauthorizedException('You need to log in.');
    const current = await this.users.tokenVersion(payload.sub);
    if (!current || !current.isActive || current.version !== payload.tv) {
      throw new UnauthorizedException('Your session has ended. Log in again.');
    }
    return { id: payload.sub, email: payload.email, role: payload.role };
  }
}
