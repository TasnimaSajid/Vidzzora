import { IsEmail, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class EmailDto {
  @IsEmail({}, { message: 'email must be a valid email address' })
  @MaxLength(160)
  email: string;
}

export class LinkTokenDto {
  @IsString()
  @MaxLength(2000)
  token: string;
}

export class ResetPasswordDto extends LinkTokenDto {
  @IsString()
  @MinLength(8)
  @MaxLength(72)
  @Matches(/(?=.*[A-Za-z])(?=.*\d)/, { message: 'password must contain at least one letter and one number' })
  password: string;
}
