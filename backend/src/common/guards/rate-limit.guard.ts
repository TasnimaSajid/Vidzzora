import { CanActivate, ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { AuthUser } from '../decorators/current-user.decorator';
import { RateLimiter } from './rate-limiter';

const HOUR = 3600;

/**
 * How often one person may use each costly part of the app. They are far above normal use: they stop
 * one account from spending the free writers, the render queue or Google's daily uploads for everybody.
 */
export const LIMITS = {
  signUp: { max: 20, windowSec: HOUR },
  password: { max: 10, windowSec: HOUR },
  email: { max: 30, windowSec: HOUR },
  create: { max: 60, windowSec: HOUR },
  writer: { max: 60, windowSec: HOUR },
  render: { max: 30, windowSec: HOUR },
  picture: { max: 200, windowSec: HOUR },
  audio: { max: 400, windowSec: HOUR },
  account: { max: 30, windowSec: HOUR },
  visit: { max: 300, windowSec: HOUR },
  report: { max: 30, windowSec: HOUR },
  // Google allows about 100 uploads a day for the whole app.
  publish: { max: 20, windowSec: 24 * HOUR },
} as const;

/** Every request of one person or, when not signed in, one address. */
const OVERALL = { max: 1500, windowSec: 60 };

const KEY = 'rateLimit';
export const RateLimit = (group: keyof typeof LIMITS) => SetMetadata(KEY, group);

/** Global guard. Runs after the login guard, so signed-in people are counted by account. */
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly limiter: RateLimiter,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    const who = req.user ? `user:${req.user.id}` : `ip:${req.ip}`;
    this.limiter.take(`all:${who}`, OVERALL.max, OVERALL.windowSec);
    const group = this.reflector.get<keyof typeof LIMITS | undefined>(KEY, context.getHandler());
    if (group) this.limiter.take(`${group}:${who}`, LIMITS[group].max, LIMITS[group].windowSec);
    return true;
  }
}
