import { PartialType } from '@nestjs/mapped-types';
import { CreateFavoriteStoryDto } from './create-favorite-story.dto';

export class UpdateFavoriteStoryDto extends PartialType(CreateFavoriteStoryDto) {}
