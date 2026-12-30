import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Put,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { IsBoolean, IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { RateLimit } from '../common/guards/rate-limit.guard';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { VOICE_MODES, VoiceMode } from '../projects/video-project.entity';
import { VoiceService } from './voice.service';
import { NARRATOR_IDS, NARRATORS } from './narrators';
import { Public } from '../common/decorators/public.decorator';
import type { Response } from 'express';

export class CloneVoiceDto {
  @IsString() @MinLength(2) @MaxLength(60) name: string;
  /** Sent as form fields, so "true" arrives as text. */
  @Transform(({ value }) => value === true || value === 'true') @IsBoolean() consent: boolean;
}

export class NarratorDto {
  @IsOptional() @IsIn([...NARRATOR_IDS, null]) voiceId: string | null;
}

export class NarrationModeDto {
  @IsIn(VOICE_MODES) mode: VoiceMode;
}

const AUDIO_LIMIT = { limits: { fileSize: 60 * 1024 * 1024 } };
const AUDIO_TYPE = /^(audio\/|video\/webm|video\/mp4|application\/octet-stream)/;

interface Upload {
  buffer: Buffer;
  mimetype: string;
}

function audioOf(file: Upload | undefined) {
  if (!file?.buffer?.length) throw new BadRequestException('Add an audio file.');
  if (!AUDIO_TYPE.test(file.mimetype || '')) throw new BadRequestException('That file is not audio. Use MP3, WAV, M4A or WebM.');
  return { data: file.buffer, contentType: file.mimetype || 'application/octet-stream' };
}

/** The built-in narrators, and the user's own cloned voice. Nobody can use the voice of another user. */
@Controller('voice')
export class VoiceController {
  constructor(private readonly voice: VoiceService) {}

  /** The free built-in narrators. */
  @Get('narrators')
  narrators() {
    return NARRATORS;
  }

  /** A few seconds of a narrator, for <audio> tags, which cannot send the login header. Nothing private in it. */
  @Public()
  @Get('narrators/:voiceId/sample')
  async sample(@Param('voiceId') voiceId: string, @Res() res: Response) {
    await this.sendWav(res, await this.voice.narratorSample(voiceId), 'public, max-age=86400');
  }

  @Get('clone')
  clonedVoice(@CurrentUser() user: AuthUser) {
    return this.voice.clonedVoice(user);
  }

  @Put('clone')
  @RateLimit('account')
  @UseInterceptors(FileInterceptor('sample', AUDIO_LIMIT))
  clone(@Body() dto: CloneVoiceDto, @UploadedFile() file: Upload | undefined, @CurrentUser() user: AuthUser) {
    return this.voice.cloneVoice(dto.name, dto.consent, audioOf(file), user);
  }

  @Delete('clone')
  @HttpCode(HttpStatus.NO_CONTENT)
  removeClone(@CurrentUser() user: AuthUser) {
    return this.voice.removeVoice(user);
  }

  /** A sentence in the user's own voice, made on the spot. */
  @Get('clone/sample')
  @RateLimit('audio')
  async cloneSample(@CurrentUser() user: AuthUser, @Res() res: Response) {
    await this.sendWav(res, await this.voice.voiceSample(user), 'private, no-store');
  }

  private async sendWav(res: Response, upstream: globalThis.Response, cache: string) {
    if (!upstream.ok) {
      const body = (await upstream.json().catch(() => null)) as { error?: string } | null;
      const status = [404, 409].includes(upstream.status) ? upstream.status : 502;
      res.status(status).json({ statusCode: status, message: body?.error && status !== 502 ? body.error : 'That voice sample could not be made.' });
      return;
    }
    res.setHeader('Content-Type', 'audio/wav');
    res.setHeader('Cache-Control', cache);
    res.send(Buffer.from(await upstream.arrayBuffer()));
  }
}

/** Who reads one video's narration, and the audio for each scene. */
@Controller('projects/:id/narration')
export class NarrationController {
  constructor(private readonly voice: VoiceService) {}

  @Get()
  get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.voice.narration(id, user);
  }

  @Put('mode')
  mode(@Param('id', ParseUUIDPipe) id: string, @Body() dto: NarrationModeDto, @CurrentUser() user: AuthUser) {
    return this.voice.setMode(id, dto.mode, user);
  }

  @Put('narrator')
  narrator(@Param('id', ParseUUIDPipe) id: string, @Body() dto: NarratorDto, @CurrentUser() user: AuthUser) {
    return this.voice.setNarrator(id, dto.voiceId ?? null, user);
  }

  @Post('generate')
  @RateLimit('audio')
  @HttpCode(HttpStatus.OK)
  generate(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.voice.generate(id, user);
  }

  @Post('generate/:index')
  @RateLimit('audio')
  @HttpCode(HttpStatus.OK)
  generateOne(@Param('id', ParseUUIDPipe) id: string, @Param('index', ParseIntPipe) index: number, @CurrentUser() user: AuthUser) {
    return this.voice.generate(id, user, index);
  }

  /** One recording of the whole script, cut at its pauses. */
  @Post('whole')
  @RateLimit('audio')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(FileInterceptor('audio', AUDIO_LIMIT))
  whole(@Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: Upload | undefined, @CurrentUser() user: AuthUser) {
    return this.voice.uploadWhole(id, audioOf(file), user);
  }

  @Put(':index')
  @RateLimit('audio')
  @UseInterceptors(FileInterceptor('audio', AUDIO_LIMIT))
  upload(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('index', ParseIntPipe) index: number,
    @UploadedFile() file: Upload | undefined,
    @CurrentUser() user: AuthUser,
  ) {
    return this.voice.uploadScene(id, index, audioOf(file), user);
  }

  @Delete(':index')
  remove(@Param('id', ParseUUIDPipe) id: string, @Param('index', ParseIntPipe) index: number, @CurrentUser() user: AuthUser) {
    return this.voice.removeScene(id, index, user);
  }
}
