import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Logger,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import type { Response } from 'express';
import { Readable, pipeline } from 'stream';
import type { ReadableStream as WebReadableStream } from 'stream/web';
import { RateLimit } from '../common/guards/rate-limit.guard';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { EngineFileKind } from './engine/engine-client';
import { RenderService } from './render.service';

export class RegenImageDto {
  @IsOptional() @IsString() @MinLength(5) @MaxLength(600) prompt?: string;
}

const PASS_HEADERS = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified'];

@Controller()
export class RenderController {
  private readonly logger = new Logger(RenderController.name);
  constructor(private readonly render: RenderService) {}

  @Post('projects/:id/render')
  @RateLimit('render')
  @HttpCode(HttpStatus.ACCEPTED)
  start(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.render.start(id, user);
  }

  @Post('projects/:id/accept-images')
  @HttpCode(HttpStatus.OK)
  accept(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.render.acceptImages(id, user);
  }

  @Get('projects/:id/render-jobs')
  list(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.render.listForProject(id, user);
  }

  @Get('render-jobs/:id')
  get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.render.getJob(id, user);
  }

  /** Scene picture states plus the token for the picture and video links below. */
  @Get('projects/:id/media')
  media(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.render.media(id, user);
  }

  @Post('projects/:id/scenes/:index/regen-image')
  @RateLimit('picture')
  @HttpCode(HttpStatus.ACCEPTED)
  regen(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('index', ParseIntPipe) index: number,
    @Body() dto: RegenImageDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.render.regenImage(id, index, dto.prompt?.trim() || undefined, user);
  }

  // The routes below are opened by <img> and <video> tags, which cannot send the
  // login header, so they are checked by the ?t= media token instead of the JWT guard.

  @Public()
  @Get('projects/:id/media/scene/:index')
  sceneImage(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('index', ParseIntPipe) index: number,
    @Query('t') token: string,
    @Query('w') w: string | undefined,
    @Res() res: Response,
  ) {
    const width = w ? Math.min(1920, Math.max(64, Number(w) || 480)) : undefined;
    return this.pipe(res, id, token, 'scene', index, { width });
  }

  /** One scene's narration from the user's own recording or cloned voice, to listen to. */
  @Public()
  @Get('projects/:id/media/voice/:index')
  voice(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('index', ParseIntPipe) index: number,
    @Query('t') token: string,
    @Query('kind') kind: string | undefined,
    @Res() res: Response,
  ) {
    return this.pipe(res, id, token, kind === 'clone' ? 'clone' : 'recording', index);
  }

  @Public()
  @Get('projects/:id/media/thumbnail/:n')
  thumbnail(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('n', ParseIntPipe) n: number,
    @Query('t') token: string,
    @Res() res: Response,
  ) {
    return this.pipe(res, id, token, 'thumbnail', n);
  }

  @Public()
  @Get('projects/:id/media/video')
  video(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('t') token: string,
    @Query('download') download: string | undefined,
    @Headers('range') range: string | undefined,
    @Res() res: Response,
  ) {
    return this.pipe(res, id, token, 'video', undefined, { range }, download ? 'vidzzora-video.mp4' : undefined);
  }

  /** The captions as an .srt file, for YouTube Studio. */
  @Public()
  @Get('projects/:id/media/captions')
  captions(@Param('id', ParseUUIDPipe) id: string, @Query('t') token: string, @Res() res: Response) {
    return this.pipe(res, id, token, 'captions', undefined, {}, 'vidzzora-captions.srt');
  }

  private async pipe(
    res: Response,
    id: string,
    token: string,
    kind: EngineFileKind,
    n?: number,
    opts: { width?: number; range?: string } = {},
    downloadName?: string,
  ) {
    const upstream = await this.render.file(id, token, kind, n, opts);
    // The browser often gives up before the engine has answered: it does when a page is left or a
    // picture is no longer needed. Then nobody is listening, so the engine's answer is dropped quietly.
    if (res.destroyed || res.writableEnded || res.socket?.destroyed) {
      void upstream.body?.cancel().catch(() => undefined);
      return;
    }
    if (!upstream.ok || !upstream.body) {
      res.status(upstream.status === 404 ? 404 : 502).json({
        statusCode: upstream.status === 404 ? 404 : 502,
        error: upstream.status === 404 ? 'Not Found' : 'Bad Gateway',
        message: upstream.status === 404 ? 'That file has not been made yet.' : 'The video engine could not send the file.',
      });
      return;
    }
    res.status(upstream.status);
    for (const h of PASS_HEADERS) {
      const v = upstream.headers.get(h);
      if (v) res.setHeader(h, v);
    }
    res.setHeader('Cache-Control', 'private, max-age=300');
    if (downloadName) res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
    // pipeline (not .pipe) so that a broken stream is cleaned up instead of crashing the
    // server: the browser aborts video requests all the time when it seeks or the tab closes,
    // and the engine connection can drop (ECONNRESET).
    const body = Readable.fromWeb(upstream.body as unknown as WebReadableStream);
    const done = (err: NodeJS.ErrnoException | null) => {
      if (!err) return;
      const code = err.code;
      if (code !== 'ERR_STREAM_PREMATURE_CLOSE' && code !== 'ECONNRESET' && code !== 'EPIPE' && code !== 'ERR_STREAM_UNABLE_TO_PIPE') {
        this.logger.warn(`Streaming ${kind} for project ${id} stopped: ${err.message}`);
      }
      if (res.destroyed) return;
      if (!res.headersSent) res.status(502).end();
      else res.destroy();
    };
    try {
      pipeline(body, res, done);
    } catch (err) {
      // Newer Node versions refuse to pipe into a response that closed a moment ago. It is the same
      // case as above: stop reading from the engine and say nothing.
      body.destroy();
      if ((err as NodeJS.ErrnoException).code !== 'ERR_STREAM_UNABLE_TO_PIPE') throw err;
    }
  }
}
