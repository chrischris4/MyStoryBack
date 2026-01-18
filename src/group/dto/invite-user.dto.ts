import { IsInt, IsOptional, IsString } from 'class-validator';

export class InviteUserDto {
  @IsOptional()
  @IsInt()
  userId?: number; // Inviter par ID utilisateur

  @IsOptional()
  @IsString()
  name?: string; // Inviter par nom d'utilisateur
}
