import { Body, Controller, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { IsBoolean } from 'class-validator';
import { RateLimit } from '../common/guards/rate-limit.guard';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { AutopilotService } from './autopilot.service';

export class AutopilotDto {
  @IsBoolean() on: boolean;
}

@Controller('projects/:id/autopilot')
export class AutopilotController {
  constructor(private readonly autopilot: AutopilotService) {}

  /** on: make the rest of this video without asking. off: the owner takes over. */
  @Post()
  @RateLimit('render')
  @HttpCode(HttpStatus.OK)
  set(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AutopilotDto, @CurrentUser() user: AuthUser) {
    return this.autopilot.set(id, dto.on, user);
  }
}
