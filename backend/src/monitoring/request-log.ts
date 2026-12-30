import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { NextFunction, Request, Response } from 'express';
import { AlertsService } from './alerts.service';

export const SLOW_MS = 3000;
/** Enough for an honest percentile, and little enough to keep in memory. */
const KEEP = 500;

const percentile = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];

/**
 * Logs changes, failures and slow answers, and once an hour how fast each route was.
 * Only the route is logged, never the part after "?", which can hold a picture or video token.
 */
@Injectable()
export class RequestLog {
  private readonly logger = new Logger('Requests');
  private readonly times = new Map<string, { count: number; ms: number[] }>();

  constructor(private readonly alerts: AlertsService) {}

  /** Express middleware, put in front of every route by bootstrap.ts. */
  use(req: Request, res: Response, next: NextFunction) {
    const started = performance.now();
    res.on('finish', () => this.done(req, res.statusCode, performance.now() - started));
    next();
  }

  done(req: Pick<Request, 'method' | 'route'>, status: number, ms: number): void {
    // An address nobody made a route for is not written out: anyone can type anything there.
    const path = typeof req.route?.path === 'string' ? req.route.path : '(unknown address)';
    const route = `${req.method} ${path}`;
    const line = `${route} ${status} ${Math.round(ms)} ms`;
    // Files are streamed for as long as the viewer watches, and writers and uploads take their time.
    const mayBeSlow = /\/media\/|script|rewrite|fix-scenes|details|narration|voice|autopilot/.test(path);
    if (status >= 500) this.logger.error(line);
    else if (ms > SLOW_MS && !mayBeSlow) this.logger.warn(`slow: ${line}`);
    else if (req.method !== 'GET') this.logger.log(line);
    if (status === 500) this.alerts.raise(`500 ${route}`, 'the server made an error', `${route} answered 500.`);
    else if (status > 500) this.alerts.tally('busy', 15, 'many requests are failing', `An outside service or the video engine is not answering. The last one was ${route} (${status}).`);
    if (!req.route || mayBeSlow) return;
    let t = this.times.get(route);
    if (!t) this.times.set(route, (t = { count: 0, ms: [] }));
    t.ms[t.count % KEEP] = ms;
    t.count += 1;
  }

  /** The five slowest routes of the last hour. */
  @Cron(CronExpression.EVERY_HOUR)
  summary(): string[] {
    const rows = [...this.times].map(([route, t]) => {
      const sorted = [...t.ms].sort((a, b) => a - b);
      return { route, count: t.count, half: percentile(sorted, 0.5), most: percentile(sorted, 0.95) };
    });
    this.times.clear();
    const lines = rows
      .sort((a, b) => b.most - a.most)
      .slice(0, 5)
      .map((r) => `${r.route}: ${r.count} requests, half within ${Math.round(r.half)} ms, 95% within ${Math.round(r.most)} ms`);
    if (lines.length) this.logger.log(`Slowest routes this hour\n  ${lines.join('\n  ')}`);
    return lines;
  }
}
