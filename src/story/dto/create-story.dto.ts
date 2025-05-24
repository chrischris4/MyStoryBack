// create-story.dto.ts
import { IsInt, IsNotEmpty, IsString, IsOptional, IsArray } from 'class-validator';

export class CreateStoryDto {
  @IsNotEmpty()
  @IsString()
  title: string;

  @IsNotEmpty()
  @IsString()
  content: string;

  @IsInt()
  userId: number;
}
