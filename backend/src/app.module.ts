import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ScheduleModule } from '@nestjs/schedule';
import { AppConfigModule } from './config/config.module';
import { dataSourceOptions } from './database/data-source';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RateLimitGuard } from './common/guards/rate-limit.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { AuditModule } from './audit/audit.module';
import { UsersModule } from './users/users.module';
import { AuthModule } from './auth/auth.module';
import { AccountModule } from './account/account.module';
import { AdminModule } from './admin/admin.module';
import { PlansModule } from './plans/plans.module';
import { SettingsModule } from './settings/settings.module';
import { PresetsModule } from './presets/presets.module';
import { ProjectsModule } from './projects/projects.module';
import { RenderModule } from './render/render.module';
import { ChannelsModule } from './channels/channels.module';
import { PublishingModule } from './publishing/publishing.module';
import { SchedulesModule } from './schedules/schedules.module';
import { AutopilotModule } from './autopilot/autopilot.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { MonitoringModule } from './monitoring/monitoring.module';

@Module({
  imports: [
    AppConfigModule,
    TypeOrmModule.forRootAsync({
      // Pending database updates are applied when the backend starts (set DB_MIGRATIONS_RUN=false to opt out),
      // so a rebuild never leaves the app with a table that is missing a column.
      useFactory: () => ({ ...dataSourceOptions(), migrationsRun: process.env.DB_MIGRATIONS_RUN !== 'false' }),
    }),
    ScheduleModule.forRoot(),
    AuditModule,
    SettingsModule,
    UsersModule,
    AuthModule,
    AccountModule,
    AdminModule,
    PlansModule,
    PresetsModule,
    ProjectsModule,
    RenderModule,
    ChannelsModule,
    PublishingModule,
    SchedulesModule,
    AutopilotModule,
    DashboardModule,
    MonitoringModule,
  ],
  providers: [
    // Order matters: authenticate first, then count the request, then check the role.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RateLimitGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule {}
