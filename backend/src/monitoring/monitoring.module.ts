import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MailModule } from '../mail/mail.module';
import { AlertsService } from './alerts.service';
import { HealthService } from './health.service';
import { MonitoringController } from './monitoring.controller';
import { PageView } from './page-view.entity';
import { RequestLog } from './request-log';

/** Logs, alerts, the health check, visit counts and errors from the browser. No outside service needed. */
@Module({
  imports: [TypeOrmModule.forFeature([PageView]), MailModule],
  controllers: [MonitoringController],
  providers: [AlertsService, HealthService, RequestLog],
})
export class MonitoringModule {}
