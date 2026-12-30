import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { VideoProject } from '../projects/video-project.entity';
import { RenderJob } from '../render/render-job.entity';
import { PublishingModule } from '../publishing/publishing.module';
import { DashboardController } from './dashboard.controller';

@Module({
  imports: [TypeOrmModule.forFeature([VideoProject, RenderJob]), PublishingModule],
  controllers: [DashboardController],
})
export class DashboardModule {}
