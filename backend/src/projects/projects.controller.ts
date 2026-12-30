import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { RateLimit } from '../common/guards/rate-limit.guard';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { ProjectsService } from './projects.service';
import { CreateProjectDto, ListProjectsQueryDto, UpdateProjectDto } from './dto/project.dto';
import { CreateSceneDto, UpdateSceneDto } from './dto/scene.dto';

@Controller('projects')
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: ListProjectsQueryDto) {
    return this.projects.list(user, q);
  }

  @Post()
  @RateLimit('create')
  create(@Body() dto: CreateProjectDto, @CurrentUser() user: AuthUser) {
    return this.projects.create(dto, user);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.projects.get(id, user);
  }

  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateProjectDto, @CurrentUser() user: AuthUser) {
    return this.projects.update(id, dto, user);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.projects.remove(id, user);
  }

  @Post(':id/generate-script')
  @RateLimit('writer')
  @HttpCode(HttpStatus.OK)
  generateScript(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.projects.generateScript(id, user);
  }

  /** Runs the script rules without approving, for the editor's warnings. */
  @Get(':id/lint')
  async lint(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    const p = await this.projects.get(id, user);
    const problems = this.projects.problems(p);
    return { ok: problems.length === 0, problems };
  }

  /** Writes every scene that breaks a rule again. */
  @Post(':id/fix-scenes')
  @RateLimit('writer')
  @HttpCode(HttpStatus.OK)
  fixScenes(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.projects.fixScenes(id, user);
  }

  @Post(':id/approve')
  @HttpCode(HttpStatus.OK)
  approve(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.projects.approve(id, user);
  }

  @Get(':id/scenes')
  scenes(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.projects.listScenes(id, user);
  }

  @Post(':id/scenes')
  addScene(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateSceneDto, @CurrentUser() user: AuthUser) {
    return this.projects.addScene(id, dto, user);
  }
}

@Controller('scenes')
export class ScenesController {
  constructor(private readonly projects: ProjectsService) {}

  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateSceneDto, @CurrentUser() user: AuthUser) {
    return this.projects.updateScene(id, dto, user);
  }

  /** Writes this scene again so it passes the script rules. */
  @Post(':id/rewrite')
  @RateLimit('writer')
  @HttpCode(HttpStatus.OK)
  rewrite(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.projects.rewriteScene(id, user);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.projects.removeScene(id, user);
  }
}
