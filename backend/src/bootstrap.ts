import { INestApplication, ValidationPipe } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { AllExceptionsFilter } from './common/filters/http-exception.filter';
import { RequestLog } from './monitoring/request-log';

/** For an API that only sends JSON, pictures and video: nothing it sends may run, be framed or be guessed at. */
function securityHeaders(_req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  // Picture and video links carry a token, which must not travel on to other sites.
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
  // Routes that may be cached say so themselves.
  res.setHeader('Cache-Control', 'no-store');
  if (process.env.NODE_ENV === 'production') res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
}

/** Shared by main.ts and the e2e tests, so tests run the same pipes and filters. */
export function configureApp(app: INestApplication, corsOrigin: string, trustProxy = 0): INestApplication {
  const server = app.getHttpAdapter().getInstance();
  server.disable('x-powered-by');
  // How many proxies stand in front. Without it every visitor behind one has the proxy's address.
  server.set('trust proxy', trustProxy);
  const log = app.get(RequestLog, { strict: false });
  app.use((req: Request, res: Response, next: NextFunction) => log.use(req, res, next));
  app.use(securityHeaders);
  app.setGlobalPrefix('api');
  app.enableCors({ origin: corsOrigin.split(','), credentials: false });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: false },
    }),
  );
  app.useGlobalFilters(new AllExceptionsFilter());
  return app;
}
