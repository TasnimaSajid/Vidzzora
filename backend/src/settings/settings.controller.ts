import { Body, Controller, Get, Inject, Patch } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../config/configuration';
import { AuditService } from '../audit/audit.service';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums';
import { SettingsService, UpdateSettingsDto } from './settings.service';

@Controller()
export class SettingsController {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  /** What the sign-up page and the creators' announcement line and the privacy policy need. Nothing private. */
  @Public()
  @Get('settings')
  async open() {
    const { signupsOpen, announcement } = await this.settings.view();
    return { signupsOpen, announcement, operator: this.config.operator };
  }

  @Get('admin/settings')
  @Roles(Role.ADMIN)
  view() {
    return this.settings.view();
  }

  @Patch('admin/settings')
  @Roles(Role.ADMIN)
  async update(@Body() dto: UpdateSettingsDto, @CurrentUser() actor: AuthUser) {
    const before = await this.settings.view();
    const after = await this.settings.update(dto);
    await this.audit.record(actor, 'SETTINGS_UPDATED', 'Settings', '1', { before, after });
    return after;
  }
}
