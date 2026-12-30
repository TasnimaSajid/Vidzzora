import { PartialType } from '@nestjs/mapped-types';
import { IsBoolean, IsEnum, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { AspectRatio, VideoFormat } from '../../common/enums';

export class CreatePresetDto {
  @IsString() @MinLength(2) @MaxLength(80) name: string;
  @IsEnum(VideoFormat) format: VideoFormat;
  @IsOptional() @IsEnum(AspectRatio) aspect?: AspectRatio;

  @Matches(/^[a-z0-9]+(-[a-z0-9]+)*$/, { message: 'brandId must be lowercase words joined by hyphens' })
  @MaxLength(60)
  brandId: string;

  @IsOptional() @IsString() @MaxLength(500) description?: string;
  @IsOptional() @Matches(/^[a-z]{2}_[a-z]+$/, { message: 'voiceId must look like am_michael' }) voiceId?: string;
  @IsOptional() @IsString() @MaxLength(500) imageStyle?: string;
  @IsOptional() @IsNumber() @Min(0.5) @Max(30) defaultMinutes?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class UpdatePresetDto extends PartialType(CreatePresetDto) {}
