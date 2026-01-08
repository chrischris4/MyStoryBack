import { IsEnum, IsNotEmpty, IsNumber, IsOptional, IsString } from 'class-validator';

export enum Platform {
  IOS = 'ios',
  ANDROID = 'android',
}

export class VerifyPurchaseDto {
  @IsEnum(Platform)
  @IsNotEmpty()
  platform: Platform;

  @IsNumber()
  @IsNotEmpty()
  planId: number;

  @IsString()
  @IsNotEmpty()
  productId: string; // ex: "premium_monthly", "premium_yearly"

  // Pour iOS
  @IsOptional()
  @IsString()
  receipt?: string; // Reçu base64 d'Apple

  @IsOptional()
  @IsString()
  transactionId?: string; // ID de transaction iOS

  // Pour Android
  @IsOptional()
  @IsString()
  purchaseToken?: string; // Token de Google Play

  @IsOptional()
  @IsString()
  packageName?: string; // ex: "com.mystoryapp"
}
