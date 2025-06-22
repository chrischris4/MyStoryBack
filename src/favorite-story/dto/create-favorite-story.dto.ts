import { IsInt } from 'class-validator';

export class CreateFavoriteStoryDto {
  @IsInt()
  profilId: number;

  @IsInt()
  storyId: number;
}
