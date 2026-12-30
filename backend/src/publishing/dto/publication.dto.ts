import { IsBoolean, IsEnum, IsISO8601, IsOptional, IsUUID } from 'class-validator';
import { PublicationStatus, Visibility } from '../../common/enums';

export class CreatePublicationDto {
  @IsUUID() channelId: string;
  /** Leave out to take the channel's next free daily slot. */
  @IsOptional() @IsISO8601() scheduledFor?: string;
  /** Upload straight away. The daily limit is for scheduled uploads, so it does not stop this one. */
  @IsOptional() @IsBoolean() now?: boolean;
  /** Upload a video that was already published once more, as a new YouTube video. */
  @IsOptional() @IsBoolean() again?: boolean;
  @IsOptional() @IsEnum(Visibility) visibility?: Visibility;
}

export class ReviewPostDto {
  /** false: do not post it with its schedule. */
  @IsBoolean() approve: boolean;
  @IsOptional() @IsEnum(Visibility) visibility?: Visibility;
}

export class ListPublicationsQueryDto {
  @IsOptional() @IsEnum(PublicationStatus) status?: PublicationStatus;
  @IsOptional() @IsUUID() channelId?: string;
}
