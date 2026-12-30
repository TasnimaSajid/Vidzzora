import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { VideoProject } from './video-project.entity';
import { Scene } from './scene.entity';
import { ProjectsService } from './projects.service';
import { StyleTestsController } from './style-tests.controller';
import { ProjectsController, ScenesController } from './projects.controller';
import { PresetsModule } from '../presets/presets.module';
import { ScriptsModule } from '../scripts/scripts.module';

@Module({
  imports: [TypeOrmModule.forFeature([VideoProject, Scene]), PresetsModule, ScriptsModule],
  providers: [ProjectsService],
  controllers: [ProjectsController, ScenesController, StyleTestsController],
  exports: [ProjectsService],
})
export class ProjectsModule {}
