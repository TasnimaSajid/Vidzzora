import { Body, Controller, Get, Post } from '@nestjs/common';
import { IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums';
import { ProjectsService } from './projects.service';

/** The shortest video the script writer plans for. */
const TEST_MINUTES = 0.5;

export class StyleTestDto {
  @IsUUID() presetId: string;
  @IsString() @MinLength(3) @MaxLength(300) topic: string;
}

/** Short videos an admin makes to see a style before creators can pick it. AutopilotService does all the steps. */
@Controller('admin/style-tests')
@Roles(Role.ADMIN)
export class StyleTestsController {
  constructor(private readonly projects: ProjectsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.projects.tests(user);
  }

  @Post()
  create(@Body() dto: StyleTestDto, @CurrentUser() user: AuthUser) {
    return this.projects.create({ title: dto.topic.slice(0, 120), topic: dto.topic, presetId: dto.presetId, targetMinutes: TEST_MINUTES }, user, { test: true });
  }
}
