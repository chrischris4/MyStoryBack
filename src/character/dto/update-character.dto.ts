import { IsString, IsOptional, MaxLength, MinLength, IsEnum, IsInt, Min, Max } from 'class-validator';
import { CharacterType } from './create-character.dto';

export class UpdateCharacterDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(50)
  name?: string;

  @IsOptional()
  @IsString()
  @MinLength(10)
  @MaxLength(2000)
  description?: string;

  @IsOptional()
  @IsEnum(CharacterType)
  type?: CharacterType;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(150)
  age?: number;

  @IsOptional()
  @IsString()
  imageUrl?: string;

  // Champs pour humains
  @IsOptional()
  @IsString()
  @MaxLength(50)
  skinColor?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  hairColor?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  eyeColor?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  clothing?: string;

  // Champs pour animaux
  @IsOptional()
  @IsString()
  @MaxLength(50)
  animalType?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  furColor?: string;

  // 🔇 voix désactivées
  // @IsOptional()
  // @IsInt()
  // voiceId?: number | null;
}
