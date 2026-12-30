import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Query, Req, Res } from '@nestjs/common';
import { Request, Response } from 'express';
import { Public } from '../common/decorators/public.decorator';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { ChannelsService } from './channels.service';
import { CONNECT_COOKIE, CONNECT_COOKIE_PATH, readCookie } from './connect-cookie';
import { UpdateChannelDto } from './dto/channel.dto';

@Controller('channels')
export class ChannelsController {
  constructor(private readonly channels: ChannelsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.channels.list(user);
  }

  @Get('youtube/connect')
  async connect(@CurrentUser() user: AuthUser, @Res({ passthrough: true }) res: Response) {
    const { url, nonce, secure } = await this.channels.connectUrl(user);
    res.cookie(CONNECT_COOKIE, nonce, { httpOnly: true, sameSite: 'lax', secure, path: CONNECT_COOKIE_PATH, maxAge: 10 * 60_000 });
    return { url };
  }

  /**
   * Google sends the browser here. Public, but the signed `state` names the user, and the
   * cookie proves this is the browser that started the sign-in.
   */
  @Public()
  @Get('youtube/callback')
  async callback(
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Query('error') error: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const next = await this.channels.handleCallback(code, state, error, readCookie(req.headers.cookie, CONNECT_COOKIE));
    res.clearCookie(CONNECT_COOKIE, { path: CONNECT_COOKIE_PATH });
    res.redirect(next);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.channels.get(id, user);
  }

  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateChannelDto, @CurrentUser() user: AuthUser) {
    return this.channels.update(id, dto, user);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.channels.remove(id, user);
  }
}
