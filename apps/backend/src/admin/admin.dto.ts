import {
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

export class BroadcastDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  title: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  message: string;

  @IsOptional()
  @IsIn(['disruption', 'delay', 'info', 'favorite_alert', 'system'])
  type?: 'disruption' | 'delay' | 'info' | 'favorite_alert' | 'system';

  @IsOptional()
  @IsString()
  @MaxLength(100)
  lineId?: string;
}

export class UnlockBadgeDto {
  @IsUUID()
  userId: string;

  @IsString()
  @IsNotEmpty()
  badgeKey: string;

  @IsOptional()
  @IsBoolean()
  replay?: boolean;
}
