import 'reflect-metadata';
import { config as loadEnv } from 'dotenv';
loadEnv();
import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import { AppModule } from './app.module';
import { configureApp } from './bootstrap';
import { APP_CONFIG, AppConfig } from './config/configuration';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const config = app.get<AppConfig>(APP_CONFIG);
  configureApp(app, config.corsOrigin, config.trustProxy);
  await app.listen(config.port, config.host);
  // Longer than the web server keeps an idle connection (60 s in deploy/Caddyfile). Otherwise it can reuse one that
  // this side has just closed, and somebody's save fails with a 502.
  const server = app.getHttpServer();
  server.keepAliveTimeout = 75_000;
  server.headersTimeout = 80_000;
  Logger.log(
    `API on http://localhost:${config.port}/api (engine: ${config.engine.mode}, scripts: ${config.script.provider}, youtube: ${config.youtube.mode})`,
    'Bootstrap',
  );
}
// Last line of defence: a dropped connection while streaming a file (the browser seeking or
// closing a video, the engine restarting) must never take the whole server down.
const CONNECTION_ERRORS = new Set(['ECONNRESET', 'EPIPE', 'ECONNABORTED', 'ERR_STREAM_PREMATURE_CLOSE', 'UND_ERR_SOCKET']);
process.on('unhandledRejection', (reason) => {
  Logger.error(`Unhandled promise rejection: ${reason instanceof Error ? reason.stack : String(reason)}`, 'Process');
});
process.on('uncaughtException', (err: NodeJS.ErrnoException) => {
  const code = err.code ?? (err.cause as NodeJS.ErrnoException | undefined)?.code;
  if (code && CONNECTION_ERRORS.has(code)) {
    Logger.warn(`Ignored a dropped connection: ${err.message}`, 'Process');
    return;
  }
  Logger.error(`Fatal error: ${err.stack ?? err.message}`, 'Process');
  process.exit(1);
});

bootstrap();
