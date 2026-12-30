import { IsEnum, IsInt, IsOptional, IsString, MaxLength, Min, MinLength } from 'class-validator';
import { PartialType } from '@nestjs/mapped-types';
import { Motion, SceneVisual } from '../../common/enums';

export class CreateSceneDto {
  /** Where to insert, starting at 1. Leave out to add at the end. */
  @IsOptional() @IsInt() @Min(1) index?: number;
  @IsOptional() @IsString() @MaxLength(40) section?: string;
  @IsString() @MinLength(3) @MaxLength(400) narration: string;
  @IsString() @MinLength(3) @MaxLength(600) imagePrompt: string;
  @IsOptional() @IsEnum(Motion) motion?: Motion;
  @IsOptional() @IsEnum(SceneVisual) visual?: SceneVisual;
  @IsOptional() @IsString() @MaxLength(4000) visualSource?: string;
  @IsOptional() @IsString() @MaxLength(40) timelineDate?: string;
  @IsOptional() @IsString() @MaxLength(80) timelineLabel?: string;
  /** Big on-screen words shown as the scene opens, for example "THE ESCAPE". */
  @IsOptional() @IsString() @MaxLength(60) title?: string;
}

export class UpdateSceneDto extends PartialType(CreateSceneDto) {}
