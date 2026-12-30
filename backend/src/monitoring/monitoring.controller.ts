import { Body, Controller, Get, HttpCode, HttpStatus, Logger, Post, Query, Res } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import type { Response } from 'express';
import { Repository } from 'typeorm';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums';
import { RateLimit } from '../common/guards/rate-limit.guard';
import { AlertsService } from './alerts.service';
import { Health, HealthService } from './health.service';
import { PageView } from './page-view.entity';

/** The pages that are counted. A fixed list, so nobody can fill the table with made-up names. */
export const PAGES = ['home', 'login', 'register', 'privacy', 'terms', 'not-found', 'app'] as const;
/** Google's limit for a page that feels fast. */
const SLOW_LCP_MS = 2500;

class VisitDto {
  @IsIn(PAGES) page: (typeof PAGES)[number];
  /** When the main content was on the screen, in milliseconds. */
  @IsOptional() @IsInt() @Min(0) @Max(600_000) loadMs?: number;
}

class BrowserErrorDto {
  @IsString() @MaxLength(500) message: string;
  @IsOptional() @IsString() @MaxLength(3000) stack?: string;
  @IsString() @MaxLength(200) page: string;
}

class DaysDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(365) days: number = 30;
}

/** One line, so text from a browser cannot pretend to be another log entry. */
const oneLine = (s: string) => s.replace(/[\p{Cc}\u2028\u2029]+/gu, ' | ');

@Controller()
export class MonitoringController {
  private readonly logger = new Logger('Browser');

  constructor(
    private readonly health: HealthService,
    private readonly alerts: AlertsService,
    @InjectRepository(PageView) private readonly views: Repository<PageView>,
  ) {}

  /** For an uptime monitor: 200 while the site works, 503 when it does not. */
  @Public()
  @Get('health/ready')
  async ready(@Res({ passthrough: true }) res: Response): Promise<Health> {
    const health = await this.health.check();
    if (health.status !== 'ok') res.status(HttpStatus.SERVICE_UNAVAILABLE);
    return health;
  }

  @Public()
  @Post('visits')
  @RateLimit('visit')
  @HttpCode(HttpStatus.NO_CONTENT)
  async visit(@Body() dto: VisitDto): Promise<void> {
    const measured = dto.loadMs === undefined ? 0 : 1;
    const slow = dto.loadMs !== undefined && dto.loadMs > SLOW_LCP_MS ? 1 : 0;
    await this.views.query(
      `INSERT INTO page_views (day, page, views, measured, slow) VALUES ((now() AT TIME ZONE 'UTC')::date, $1, 1, $2, $3)
       ON CONFLICT (day, page) DO UPDATE SET views = page_views.views + 1, measured = page_views.measured + excluded.measured, slow = page_views.slow + excluded.slow`,
      [dto.page, measured, slow],
    );
  }

  @Public()
  @Post('browser-errors')
  @RateLimit('report')
  @HttpCode(HttpStatus.NO_CONTENT)
  browserError(@Body() dto: BrowserErrorDto): void {
    this.logger.error(oneLine(`${dto.page}: ${dto.message}${dto.stack ? ` | ${dto.stack}` : ''}`));
    // The letter does not repeat the text, because anyone can send one of these.
    this.alerts.tally('browser', 10, 'pages are breaking in the browser', 'Visitors saw errors on the site. Search the server log for "Browser".');
  }

  @Get('admin/visits')
  @Roles(Role.ADMIN)
  list(@Query() { days }: DaysDto): Promise<PageView[]> {
    return this.views
      .createQueryBuilder('v')
      .where(`v.day > (now() AT TIME ZONE 'UTC')::date - CAST(:days AS int)`, { days })
      .orderBy('v.day', 'DESC')
      .addOrderBy('v.page')
      .getMany();
  }
}
