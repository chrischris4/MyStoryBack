import { IsEmail, IsInt, IsOptional } from 'class-validator';

export class InviteUserDto {
  @IsOptional()
  @IsInt()
  userId?: number; // Inviter par ID utilisateur

  @IsOptional()
  @IsEmail()
  email?: string; // Inviter par email
}
