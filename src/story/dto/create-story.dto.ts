import { IsInt, IsNotEmpty, IsString, IsOptional } from 'class-validator';

export class CreateStoryDto {
  @IsNotEmpty()
  @IsString()
  title: string;

  @IsNotEmpty()
  @IsString()
  content: string; // Le prompt ou thème de l'histoire

  @IsInt()
  profilId: number; // obligatoire, lié à la table Profil

  @IsInt()
  numberOfPages: number; // combien de pages tu veux générer
}
