import { IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';

export class UpdateChannelDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(120) title?: string;
  /** Google allows about 100 uploads a day for the whole app, shared by every user, so keep this small. */
  @IsOptional() @IsInt() @Min(1) @Max(3) dailyUploadLimit?: number;
}
