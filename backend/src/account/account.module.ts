import { Module } from '@nestjs/common';
import { ChannelsModule } from '../channels/channels.module';
import { RenderModule } from '../render/render.module';
import { UsersModule } from '../users/users.module';
import { AccountController } from './account.controller';
import { AccountService } from './account.service';

@Module({
  imports: [UsersModule, ChannelsModule, RenderModule],
  providers: [AccountService],
  controllers: [AccountController],
})
export class AccountModule {}
