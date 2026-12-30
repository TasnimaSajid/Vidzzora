import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ProjectsModule } from '../projects/projects.module';
import { VideoProject } from '../projects/video-project.entity';
import { RenderModule } from '../render/render.module';
import { PublishingModule } from '../publishing/publishing.module';
import { UsersModule } from '../users/users.module';
import { AutopilotController } from './autopilot.controller';
import { AutopilotService } from './autopilot.service';

@Module({
  imports: [TypeOrmModule.forFeature([VideoProject]), ProjectsModule, PublishingModule, RenderModule, UsersModule],
  providers: [AutopilotService],
  controllers: [AutopilotController],
})
export class AutopilotModule {}
