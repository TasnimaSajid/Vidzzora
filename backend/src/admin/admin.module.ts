import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module';
import { PlansModule } from '../plans/plans.module';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';

@Module({ imports: [UsersModule, PlansModule], providers: [AdminService], controllers: [AdminController] })
export class AdminModule {}
