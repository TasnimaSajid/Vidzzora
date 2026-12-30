import { BadRequestException, Body, Controller, Delete, HttpCode, HttpStatus, Param, ParseIntPipe, ParseUUIDPipe, Patch, Post, Put, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ArrayMaxSize, IsArray, IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { RateLimit } from '../common/guards/rate-limit.guard';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { DetailsService } from './details.service';

export class UpdateDetailsDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(100) youtubeTitle?: string;
  @IsOptional() @IsString() @MaxLength(5000) description?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(30) @IsString({ each: true }) @MaxLength(40, { each: true }) tags?: string[];
  @IsOptional() @IsString() @MaxLength(40) thumbnailText?: string;
  /** Which of the three thumbnails goes to YouTube. */
  @IsOptional() @IsIn([1, 2, 3]) thumbnail?: number;
}

const PICTURE_BYTES = 10 * 1024 * 1024;
const PICTURE_TYPE = /^image\/(jpeg|png|webp)$/;
const thumbnailNumber = (n: number) => {
  if (![1, 2, 3].includes(n)) throw new BadRequestException('Thumbnails are numbered 1 to 3.');
  return n;
};

/** What a finished video goes to YouTube with. */
@Controller('projects/:id/youtube-details')
export class DetailsController {
  constructor(private readonly details: DetailsService) {}

  /** Has the writer make them (again). Answers at once; the project's detailsState says when it is done. */
  @Post()
  @RateLimit('writer')
  @HttpCode(HttpStatus.ACCEPTED)
  write(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.details.request(id, user);
  }

  @Patch()
  @RateLimit('writer')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateDetailsDto, @CurrentUser() user: AuthUser) {
    return this.details.update(id, dto, user);
  }

  /** The user's own picture for one of the three thumbnails, in any format of video. */
  @Put('thumbnail/:n')
  @RateLimit('writer')
  @UseInterceptors(FileInterceptor('picture', { limits: { fileSize: PICTURE_BYTES, files: 1 } }))
  setPicture(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('n', ParseIntPipe) n: number,
    @UploadedFile() file: { buffer: Buffer; mimetype: string } | undefined,
    @CurrentUser() user: AuthUser,
  ) {
    if (!file?.buffer?.length) throw new BadRequestException('Choose a picture to upload.');
    if (!PICTURE_TYPE.test(file.mimetype)) throw new BadRequestException('Use a JPEG, PNG or WebP picture.');
    return this.details.setThumbnailPicture(id, thumbnailNumber(n), { data: file.buffer, contentType: file.mimetype }, user);
  }

  @Delete('thumbnail/:n')
  @RateLimit('writer')
  removePicture(@Param('id', ParseUUIDPipe) id: string, @Param('n', ParseIntPipe) n: number, @CurrentUser() user: AuthUser) {
    return this.details.removeThumbnailPicture(id, thumbnailNumber(n), user);
  }
}
