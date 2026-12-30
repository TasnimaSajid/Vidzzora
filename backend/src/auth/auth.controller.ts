import { Body, Controller, Get, HttpCode, HttpStatus, Ip, Post } from '@nestjs/common';
import { Public } from '../common/decorators/public.decorator';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { RateLimit } from '../common/guards/rate-limit.guard';
import { AuthService } from './auth.service';
import { AuditService } from '../audit/audit.service';
import { ChangePasswordDto, RegisterDto } from './dto/register.dto';
import { EmailDto, LinkTokenDto, ResetPasswordDto } from './dto/email.dto';
import { EmailLinksService } from './email-links.service';
import { LoginDto } from './dto/login.dto';
import { UsersService } from '../users/users.service';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly links: EmailLinksService,
    private readonly users: UsersService,
    private readonly audit: AuditService,
  ) {}

  @Public()
  @Post('register')
  @RateLimit('signUp')
  register(@Body() dto: RegisterDto) {
    return this.auth.register(dto);
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  login(@Body() dto: LoginDto, @Ip() ip: string) {
    return this.auth.login(dto, ip);
  }

  @Public()
  @Post('forgot-password')
  @RateLimit('email')
  @HttpCode(HttpStatus.NO_CONTENT)
  forgotPassword(@Body() dto: EmailDto) {
    return this.links.sendReset(dto.email);
  }

  @Public()
  @Post('reset-password')
  @RateLimit('email')
  @HttpCode(HttpStatus.NO_CONTENT)
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.links.reset(dto.token, dto.password);
  }

  @Public()
  @Post('confirm-email')
  @RateLimit('email')
  @HttpCode(HttpStatus.NO_CONTENT)
  confirmEmail(@Body() dto: LinkTokenDto) {
    return this.links.confirm(dto.token);
  }

  @Public()
  @Post('confirm-email/resend')
  @RateLimit('email')
  @HttpCode(HttpStatus.NO_CONTENT)
  resendConfirmation(@Body() dto: EmailDto) {
    return this.links.sendConfirmation(dto.email);
  }

  /** Ends every session of this user: tokens issued before now stop working. */
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(@CurrentUser() user: AuthUser) {
    await this.auth.logout(user.id);
  }

  @Post('password')
  @RateLimit('password')
  @HttpCode(HttpStatus.NO_CONTENT)
  async password(@Body() dto: ChangePasswordDto, @CurrentUser() user: AuthUser) {
    await this.users.changePassword(user.id, dto.current, dto.next);
    await this.audit.record(user, 'PASSWORD_CHANGED', 'User', user.id);
  }

  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return this.users.findById(user.id);
  }
}
