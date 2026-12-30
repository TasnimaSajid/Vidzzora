import { PartialType } from '@nestjs/mapped-types';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  Validate,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import { Visibility } from '../../common/enums';
import { isValidTimeZone } from '../../common/utils/timezone';

@ValidatorConstraint({ name: 'timezone' })
class IsTimeZone implements ValidatorConstraintInterface {
  validate(v: unknown) {
    return typeof v === 'string' && isValidTimeZone(v);
  }
  defaultMessage() {
    return 'timezone must be an IANA time zone such as Asia/Karachi';
  }
}

export class CreateScheduleDto {
  @IsString() @MinLength(2) @MaxLength(80) name: string;
  @IsUUID() channelId: string;
  @IsUUID() presetId: string;

  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'timeOfDay must be HH:mm, 24-hour' })
  timeOfDay: string;

  @IsOptional() @Validate(IsTimeZone) timezone?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(365)
  @IsString({ each: true })
  @MinLength(5, { each: true })
  @MaxLength(300, { each: true })
  topics: string[];

  /** Null: the style's usual length. */
  @IsOptional() @IsNumber() @Min(0.5) @Max(30) targetMinutes?: number | null;
  @IsOptional() @IsEnum(Visibility) visibility?: Visibility;
  @IsOptional() @IsBoolean() autoPost?: boolean;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class UpdateScheduleDto extends PartialType(CreateScheduleDto) {}
