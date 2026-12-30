import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { StylePreset } from './style-preset.entity';
import { StyleCover } from './style-cover.entity';
import { VideoProject } from '../projects/video-project.entity';
import { PresetsService } from './presets.service';
import { PresetsController } from './presets.controller';

@Module({
  imports: [TypeOrmModule.forFeature([StylePreset, StyleCover, VideoProject])],
  providers: [PresetsService],
  controllers: [PresetsController],
  exports: [PresetsService],
})
export class PresetsModule {}
