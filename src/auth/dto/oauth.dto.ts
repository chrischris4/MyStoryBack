import { IsString, IsOptional, IsEnum } from 'class-validator';

export enum OAuthProvider {
  GOOGLE = 'google',
  FACEBOOK = 'facebook',
}

export class OAuthLoginDto {
  @IsEnum(OAuthProvider)
  provider: OAuthProvider;

  @IsString()
  accessToken: string;

  @IsOptional()
  @IsString()
  name?: string;
}
