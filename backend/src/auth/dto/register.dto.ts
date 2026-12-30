import { IsEmail, IsString, Matches, MaxLength, MinLength } from 'class-validator';

/** The same rules for a first password and a new one. */
export class ChangePasswordDto {
  @IsString()
  @MaxLength(72)
  current: string;

  @IsString()
  @MinLength(8)
  @MaxLength(72)
  @Matches(/(?=.*[A-Za-z])(?=.*\d)/, { message: 'password must contain at least one letter and one number' })
  next: string;
}

export class RegisterDto {
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name: string;

  @IsEmail({}, { message: 'email must be a valid email address' })
  @MaxLength(160)
  email: string;

  @IsString()
  @MinLength(8)
  @MaxLength(72) // bcrypt reads at most 72 bytes
  @Matches(/(?=.*[A-Za-z])(?=.*\d)/, { message: 'password must contain at least one letter and one number' })
  password: string;
}
