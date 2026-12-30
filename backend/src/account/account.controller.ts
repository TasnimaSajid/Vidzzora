import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { IsString, MaxLength } from 'class-validator';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { RateLimit } from '../common/guards/rate-limit.guard';
import { AccountService } from './account.service';

export class DeleteAccountDto {
  @IsString()
  @MaxLength(72)
  password: string;
}

@Controller('account')
export class AccountController {
  constructor(private readonly account: AccountService) {}

  /** Asks for the password again, so an unlocked computer is not enough. */
  @Post('delete')
  @RateLimit('password')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Body() dto: DeleteAccountDto, @CurrentUser() user: AuthUser) {
    return this.account.remove(user, dto.password);
  }
}
