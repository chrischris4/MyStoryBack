import { IsOptional, IsString, IsUrl, MaxLength } from 'class-validator';

export class UpdateProfilDto {
  @IsOptional()
  @IsString()
  @MaxLength(50)
  name?: string;

  @IsOptional()
  @IsUrl({}, { message: 'imageUrl doit être une URL valide' })
  imageUrl?: string;
}
