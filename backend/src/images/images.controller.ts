import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Post, Put } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { RateLimit } from '../common/guards/rate-limit.guard';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { ImageAccountService } from './image-account.service';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class FinishLoginDto {
  @IsString() @MinLength(1) @MaxLength(2000) code: string;
  @IsString() @MinLength(1) @MaxLength(2000) state: string;
}

export class SaveTokenDto {
  @Transform(trim) @IsString() @Matches(/^[0-9a-f]{32}$/, { message: 'The account ID is 32 letters and digits, from your Cloudflare dashboard.' })
  accountId: string;

  @Transform(trim) @IsString() @MinLength(20, { message: 'That does not look like a Cloudflare token.' }) @MaxLength(400) @Matches(/^\S+$/, { message: 'The token has no spaces in it.' })
  token: string;
}

/** The user's own Cloudflare account for pictures. Its token is write-only. */
@Controller('images/account')
export class ImagesController {
  constructor(private readonly accounts: ImageAccountService) {}

  @Get()
  view(@CurrentUser() user: AuthUser) {
    return this.accounts.view(user);
  }

  @Get('login')
  login(@CurrentUser() user: AuthUser) {
    return this.accounts.loginUrl(user);
  }

  @Post('login')
  @RateLimit('account')
  @HttpCode(HttpStatus.OK)
  finish(@Body() dto: FinishLoginDto, @CurrentUser() user: AuthUser) {
    return this.accounts.finishLogin(dto.code, dto.state, user);
  }

  @Put('token')
  @RateLimit('account')
  saveToken(@Body() dto: SaveTokenDto, @CurrentUser() user: AuthUser) {
    return this.accounts.saveToken(dto.accountId, dto.token, user);
  }

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  disconnect(@CurrentUser() user: AuthUser) {
    return this.accounts.disconnect(user);
  }
}
