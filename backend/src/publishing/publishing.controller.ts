import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { RateLimit } from '../common/guards/rate-limit.guard';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { PublishingService } from './publishing.service';
import { CreatePublicationDto, ListPublicationsQueryDto, ReviewPostDto } from './dto/publication.dto';

@Controller()
export class PublishingController {
  constructor(private readonly publishing: PublishingService) {}

  @Get('publications')
  list(@CurrentUser() user: AuthUser, @Query() q: ListPublicationsQueryDto) {
    return this.publishing.list(user, q);
  }

  @Post('projects/:id/publications')
  @RateLimit('publish')
  book(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CreatePublicationDto, @CurrentUser() user: AuthUser) {
    return this.publishing.book(id, dto, user);
  }

  /** The owner's answer to a finished video from a schedule: post it on its day, or not. */
  @RateLimit('publish')
  @Post('projects/:id/post-review')
  @HttpCode(HttpStatus.OK)
  review(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ReviewPostDto, @CurrentUser() user: AuthUser) {
    return this.publishing.review(id, dto, user);
  }

  /** Puts the chosen thumbnail on a video that is already on YouTube. */
  @RateLimit('publish')
  @Post('publications/:id/thumbnail')
  @HttpCode(HttpStatus.OK)
  thumbnail(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.publishing.resendThumbnail(id, user);
  }

  /** Cancels a scheduled upload. The row stays, with status CANCELLED, for the history. */
  @Delete('publications/:id')
  cancel(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.publishing.cancel(id, user);
  }
}
