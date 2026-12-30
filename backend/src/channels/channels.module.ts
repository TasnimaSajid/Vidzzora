import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Channel } from './channel.entity';
import { ChannelsService } from './channels.service';
import { ChannelsController } from './channels.controller';
import { YoutubeService } from './youtube.service';
import { AuthModule } from '../auth/auth.module';
import { UsersModule } from '../users/users.module';

@Module({
  imports: [TypeOrmModule.forFeature([Channel]), AuthModule, UsersModule],
  providers: [ChannelsService, YoutubeService],
  controllers: [ChannelsController],
  exports: [ChannelsService, YoutubeService],
})
export class ChannelsModule {}
