import { BadRequestException, Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { UsersService } from '../users/users.service';
import { AuditService } from '../audit/audit.service';
import { PlansService } from '../plans/plans.service';
import { AdminService } from './admin.service';
import { HandOverDto, ListUsersQueryDto, UpdateUserDto } from './dto/update-user.dto';

@Controller('admin')
@Roles(Role.ADMIN)
export class AdminController {
  constructor(
    private readonly users: UsersService,
    private readonly audit: AuditService,
    private readonly admin: AdminService,
    private readonly plans: PlansService,
  ) {}

  @Get('overview')
  overview(@CurrentUser() user: AuthUser) {
    return this.admin.overview(user);
  }

  /** Moves the admin's own videos, channels and schedules to a creator account. */
  @Post('hand-over')
  @HttpCode(HttpStatus.OK)
  handOver(@Body() dto: HandOverDto, @CurrentUser() user: AuthUser) {
    return this.admin.handOver(user, dto.toUserId);
  }

  @Get('users')
  list(@Query() q: ListUsersQueryDto) {
    return this.admin.listUsers(q.search, q.role);
  }

  @Get('users/:id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.users.findById(id);
  }

  @Patch('users/:id')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateUserDto, @CurrentUser() actor: AuthUser) {
    if (id === actor.id && (dto.role === Role.CREATOR || dto.isActive === false)) {
      throw new BadRequestException('You cannot remove your own admin access.');
    }
    const before = await this.users.findById(id);
    if (dto.planId && dto.planId !== before.planId && !(await this.plans.get(dto.planId)).isActive) {
      throw new BadRequestException('That plan is turned off.');
    }
    const user = await this.users.update(id, dto);
    await this.audit.record(actor, 'USER_UPDATED', 'User', id, {
      before: { role: before.role, isActive: before.isActive, name: before.name, planId: before.planId },
      after: { role: user.role, isActive: user.isActive, name: user.name, planId: user.planId },
    });
    return user;
  }
}
