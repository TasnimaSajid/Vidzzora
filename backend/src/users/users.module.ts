import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from './user.entity';
import { Plan } from '../plans/plan.entity';
import { UsersService } from './users.service';

@Module({
  imports: [TypeOrmModule.forFeature([User, Plan])],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
