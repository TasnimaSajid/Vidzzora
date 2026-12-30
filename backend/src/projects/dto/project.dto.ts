import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { AspectRatio, ProjectStatus, VideoFormat } from '../../common/enums';
import type { AutoState } from '../video-project.entity';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';

export class CreateProjectDto {
  @IsString() @MinLength(3) @MaxLength(120) title: string;
  @IsString() @MinLength(5) @MaxLength(300) topic: string;
  @IsUUID() presetId: string;
  @IsOptional() @IsEnum(AspectRatio) aspect?: AspectRatio;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0.5) @Max(30) targetMinutes?: number;
}

export class UpdateProjectDto {
  @IsOptional() @IsString() @MinLength(3) @MaxLength(120) title?: string;
  @IsOptional() @IsString() @MinLength(5) @MaxLength(300) topic?: string;
  @IsOptional() @IsNumber() @Min(0.5) @Max(30) targetMinutes?: number;
  @IsOptional() @IsString() @MaxLength(60) structure?: string;
  @IsOptional() @IsString() @MaxLength(300) centralQuestion?: string;
  @IsOptional() @IsString() @MaxLength(5000) description?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(15)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  tags?: string[];
}

export class ListProjectsQueryDto extends PaginationQueryDto {
  @IsOptional() @IsString() @MaxLength(80) search?: string;
  @IsOptional() @IsEnum(ProjectStatus) status?: ProjectStatus;
  /** review: made by a schedule and waiting for its owner before it posts. */
  @IsOptional() @IsIn(['running', 'review', 'stopped']) autoState?: AutoState;
  @IsOptional() @IsEnum(VideoFormat) format?: VideoFormat;
  @IsOptional() @IsEnum(AspectRatio) aspect?: AspectRatio;
}
