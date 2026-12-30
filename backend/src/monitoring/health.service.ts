import { Inject, Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { stat, statfs } from 'fs/promises';
import { DataSource } from 'typeorm';
import { APP_CONFIG, AppConfig } from '../config/configuration';
import { AlertsService } from './alerts.service';

export interface Health {
  status: 'ok' | 'down';
  database: 'ok' | 'down';
  engine: 'ok' | 'down' | 'off';
}

const LOW_DISK_GB = 5;
const BACKUP_HOURS = 30;

/** Checks the parts Vidzzora stands on: for an uptime monitor, and every five minutes for the owner's alerts. */
@Injectable()
export class HealthService {
  private last: { at: number; health: Promise<Health> } | null = null;
  /** A part must fail twice in a row before an alert, so a restart sends no letter. */
  private readonly failed = new Set<string>();

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly alerts: AlertsService,
  ) {}

  /** Kept for ten seconds, because this route is open to everyone. */
  check(now = Date.now()): Promise<Health> {
    if (!this.last || now - this.last.at > 10_000) this.last = { at: now, health: this.look() };
    return this.last.health;
  }

  private async look(): Promise<Health> {
    const [database, engine] = await Promise.all([this.database(), this.engine()]);
    // Without the engine people can still sign in, write and post, so the site itself is up.
    return { status: database, database, engine };
  }

  private async database(): Promise<'ok' | 'down'> {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error('timeout')), 3000)));
    try {
      await Promise.race([this.db.query('SELECT 1'), late]);
      return 'ok';
    } catch {
      return 'down';
    } finally {
      clearTimeout(timer);
    }
  }

  private async engine(): Promise<Health['engine']> {
    if (this.config.engine.mode !== 'http') return 'off';
    try {
      return (await fetch(`${this.config.engine.url}/health`, { signal: AbortSignal.timeout(3000) })).ok ? 'ok' : 'down';
    } catch {
      return 'down';
    }
  }

  @Cron(CronExpression.EVERY_5_MINUTES)
  async watch(): Promise<void> {
    const h = await this.check();
    this.report('database', h.database === 'down', 'the database is not answering', 'Nobody can sign in or save anything until it is back.');
    this.report('engine', h.engine === 'down', 'the video engine is not answering', 'Videos cannot be made until it is back.');
    const free = await this.freeDiskGb();
    this.report('disk', free !== null && free < LOW_DISK_GB, 'the disk is almost full', `Only ${free} GB is left where the videos are kept.`);
    const age = await this.backupHours();
    this.report('backup', age !== null && age > BACKUP_HOURS, 'the daily backup did not run', 'The newest copy of the database is more than a day old.');
    if (h.database === 'ok') {
      const [{ failed }] = await this.db.query(`SELECT COUNT(*)::int AS failed FROM render_jobs WHERE state = 'failed' AND finished_at > now() - interval '1 hour'`);
      this.report('renders', failed >= 5, 'many videos are failing', `${failed} videos stopped in the last hour. The admin page shows why.`);
    }
  }

  private report(key: string, isBad: boolean, subject: string, detail: string): void {
    if (!isBad) {
      this.failed.delete(key);
      this.alerts.clear(key);
    } else if (this.failed.has(key)) this.alerts.raise(key, subject, detail);
    else this.failed.add(key);
  }

  private async freeDiskGb(): Promise<number | null> {
    try {
      const s = await statfs(this.config.engine.dataDir);
      return Math.round((s.bavail * s.bsize) / 1e9);
    } catch {
      return null;
    }
  }

  /** The live server's backup container touches this file after each good backup. Null where there is none. */
  private async backupHours(): Promise<number | null> {
    if (!this.config.backupStatusFile) return null;
    try {
      return (Date.now() - (await stat(this.config.backupStatusFile)).mtimeMs) / 3_600_000;
    } catch {
      return Infinity;
    }
  }
}
