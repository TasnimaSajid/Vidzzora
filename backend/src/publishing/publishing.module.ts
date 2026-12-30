import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Publication } from './publication.entity';
import { VideoProject } from '../projects/video-project.entity';
import { Schedule } from '../schedules/schedule.entity';
import { Channel } from '../channels/channel.entity';
import { ChannelsModule } from '../channels/channels.module';
import { PublishingService } from './publishing.service';
import { PublishingController } from './publishing.controller';

@Module({
  imports: [TypeOrmModule.forFeature([Publication, VideoProject, Schedule, Channel]), ChannelsModule],
  providers: [PublishingService],
  controllers: [PublishingController],
  exports: [PublishingService],
})
export class PublishingModule {}
