import {
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateFavoriteDto {
  @IsOptional()
  @IsIn(['journey', 'line'])
  type?: 'journey' | 'line';

  @IsOptional()
  @IsString()
  @MaxLength(100)
  lineId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  from?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  to?: string;

  @IsString()
  @MaxLength(255)
  mode: string;

  @IsString()
  @MaxLength(50)
  modeColor: string;

  @IsString()
  @MaxLength(255)
  duration: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  departureTime?: string;

  @IsNumber()
  @Min(0)
  co2: number;

  @IsOptional()
  @IsNumber()
  @Min(-90)
  @Max(90)
  originLat?: number;

  @IsOptional()
  @IsNumber()
  @Min(-180)
  @Max(180)
  originLon?: number;

  @IsOptional()
  @IsNumber()
  @Min(-90)
  @Max(90)
  destLat?: number;

  @IsOptional()
  @IsNumber()
  @Min(-180)
  @Max(180)
  destLon?: number;
}

export class CreateHistoryDto {
  @IsString()
  @MaxLength(255)
  from: string;

  @IsString()
  @MaxLength(255)
  to: string;

  @IsString()
  @MaxLength(255)
  mode: string;

  @IsString()
  @MaxLength(50)
  modeColor: string;

  @IsString()
  @MaxLength(255)
  duration: string;

  @IsNumber()
  @Min(0)
  co2: number;

  @IsOptional()
  @IsNumber()
  @Min(-90)
  @Max(90)
  originLat?: number;

  @IsOptional()
  @IsNumber()
  @Min(-180)
  @Max(180)
  originLon?: number;

  @IsOptional()
  @IsNumber()
  @Min(-90)
  @Max(90)
  destLat?: number;

  @IsOptional()
  @IsNumber()
  @Min(-180)
  @Max(180)
  destLon?: number;
}
