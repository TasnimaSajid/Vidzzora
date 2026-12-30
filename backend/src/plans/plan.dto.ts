import { PartialType } from '@nestjs/mapped-types';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { PlanInterval } from './plan.entity';

export class CreatePlanDto {
  @IsString() @MinLength(2) @MaxLength(60) name: string;
  @IsOptional() @IsString() @MaxLength(300) description?: string;
  @IsOptional() @IsInt() @Min(0) @Max(100_000_000) priceCents?: number;
  @IsOptional() @Matches(/^[A-Z]{3}$/, { message: 'currency must be three capital letters, like USD' }) currency?: string;
  @IsOptional() @IsIn(['month', 'year']) interval?: PlanInterval;
  /** Null means no limit. */
  @IsOptional() @IsInt() @Min(1) @Max(100_000) videosPerMonth?: number | null;
  @IsOptional() @IsInt() @Min(1) @Max(100_000) imagesPerDay?: number | null;
  /** Null means every style. */
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) presetIds?: string[] | null;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class UpdatePlanDto extends PartialType(CreatePlanDto) {}
