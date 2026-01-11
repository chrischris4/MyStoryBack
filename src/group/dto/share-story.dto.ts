import { IsInt } from 'class-validator';

export class ShareStoryDto {
  @IsInt()
  storyId: number;
}
