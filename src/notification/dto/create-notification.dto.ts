import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

export class RegisterPushTokenDto {
  @IsString()
  @MaxLength(255)
  pushToken: string;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  language?: string;
}

export class UpdateNotificationSettingsDto {
  @IsBoolean()
  enabled: boolean;
}
