import {
  IsEmail,
  IsString,
  MaxLength,
  MinLength,
  IsOptional,
  IsIn,
  IsBoolean,
} from 'class-validator';

export class RegisterDto {
  @IsEmail()
  email: string;

  @IsString()
  @MinLength(8)
  password: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  displayName?: string;

  @IsOptional()
  @IsIn(['rapide', 'eco', 'economique'])
  preferredMode?: string;

  @IsOptional()
  @IsBoolean()
  accessibilityNeeds?: boolean;
}

export class LoginDto {
  @IsEmail()
  email: string;

  @IsString()
  password: string;
}

export class UpdateProfileDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  displayName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  avatar?: string;

  @IsOptional()
  @IsIn(['rapide', 'eco', 'economique'])
  preferredMode?: string;

  @IsOptional()
  @IsBoolean()
  accessibilityNeeds?: boolean;
}

export class ChangePasswordDto {
  @IsString()
  @MinLength(8)
  currentPassword: string;

  @IsString()
  @MinLength(8)
  newPassword: string;

  @IsString()
  confirmPassword: string;
}

export class ForgotPasswordDto {
  @IsEmail()
  email: string;
}

export class ResetPasswordDto {
  @IsString()
  token: string;

  @IsString()
  @MinLength(8)
  newPassword: string;

  @IsString()
  confirmPassword: string;
}

// ─── RGPD Consent DTO (§9.2 Dossier Technique) ───
export class ConsentDto {
  @IsBoolean()
  consentGeoloc: boolean;

  @IsBoolean()
  consentCookies: boolean;

  @IsBoolean()
  consentHistory: boolean;

  @IsOptional()
  @IsString()
  consentVersion?: string;
}

export class NotificationsPreferenceDto {
  @IsBoolean()
  enabled: boolean;
}
