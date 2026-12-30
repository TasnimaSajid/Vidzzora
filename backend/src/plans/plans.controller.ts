import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums';
import { CreatePlanDto, UpdatePlanDto } from './plan.dto';
import { PlansService } from './plans.service';

@Controller('admin/plans')
@Roles(Role.ADMIN)
export class PlansController {
  constructor(
    private readonly plans: PlansService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  list() {
    return this.plans.list();
  }

  @Post()
  async create(@Body() dto: CreatePlanDto, @CurrentUser() actor: AuthUser) {
    const p = await this.plans.create(dto);
    await this.audit.record(actor, 'PLAN_CREATED', 'Plan', p.id, { name: p.name, priceCents: p.priceCents });
    return p;
  }

  @Patch(':id')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdatePlanDto, @CurrentUser() actor: AuthUser) {
    const p = await this.plans.update(id, dto);
    await this.audit.record(actor, 'PLAN_UPDATED', 'Plan', id, { changes: dto });
    return p;
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: AuthUser) {
    const p = await this.plans.remove(id);
    await this.audit.record(actor, 'PLAN_DELETED', 'Plan', id, { name: p.name });
  }
}
