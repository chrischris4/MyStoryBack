import { IsInt } from 'class-validator';

export class CreateFavoriteStoryDto {
  @IsInt()
  userId: number;

  @IsInt()
  storyId: number;
}
