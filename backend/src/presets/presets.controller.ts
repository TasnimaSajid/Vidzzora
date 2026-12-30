import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Put, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { AuditService } from '../audit/audit.service';
import { PresetsService } from './presets.service';
import { CreatePresetDto, UpdatePresetDto } from './dto/preset.dto';

@Controller('presets')
export class PresetsController {
  constructor(
    private readonly presets: PresetsService,
    private readonly audit: AuditService,
  ) {}

  /** Creators see active presets; admins see all. */
  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.presets.list(user.role === Role.ADMIN);
  }

  /** What a new style can be built from. */
  @Get('options')
  @Roles(Role.ADMIN)
  options() {
    return this.presets.options();
  }

  /** For <img> tags, which cannot send the login header. A style's cover is not private. */
  @Public()
  @Get(':id/cover')
  async cover(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const c = await this.presets.cover(id);
    res.setHeader('Content-Type', c.mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=604800');
    res.send(c.data);
  }

  @Put(':id/cover')
  @Roles(Role.ADMIN)
  @UseInterceptors(FileInterceptor('cover', { limits: { fileSize: 5 * 1024 * 1024 } }))
  async setCover(@Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: { buffer: Buffer } | undefined, @CurrentUser() actor: AuthUser) {
    const p = await this.presets.setCover(id, file?.buffer);
    await this.audit.record(actor, 'PRESET_COVER_CHANGED', 'StylePreset', id, { name: p.name });
    return p;
  }

  @Delete(':id/cover')
  @Roles(Role.ADMIN)
  async removeCover(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: AuthUser) {
    const p = await this.presets.removeCover(id);
    await this.audit.record(actor, 'PRESET_COVER_REMOVED', 'StylePreset', id, { name: p.name });
    return p;
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.presets.get(id, user.role === Role.ADMIN);
  }

  @Post()
  @Roles(Role.ADMIN)
  async create(@Body() dto: CreatePresetDto, @CurrentUser() actor: AuthUser) {
    const p = await this.presets.create(dto);
    await this.audit.record(actor, 'PRESET_CREATED', 'StylePreset', p.id, { name: p.name, format: p.format });
    return p;
  }

  @Patch(':id')
  @Roles(Role.ADMIN)
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdatePresetDto, @CurrentUser() actor: AuthUser) {
    const p = await this.presets.update(id, dto);
    await this.audit.record(actor, 'PRESET_UPDATED', 'StylePreset', id, { changes: dto });
    return p;
  }

  @Delete(':id')
  @Roles(Role.ADMIN)
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: AuthUser) {
    const p = await this.presets.remove(id);
    await this.audit.record(actor, 'PRESET_DELETED', 'StylePreset', id, { name: p.name });
  }
}
