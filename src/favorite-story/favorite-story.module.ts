import { Module } from '@nestjs/common';
import { FavoriteStoryService } from './favorite-story.service';
import { FavoriteStoryController } from './favorite-story.controller';

@Module({
  controllers: [FavoriteStoryController],
  providers: [FavoriteStoryService],
})
export class FavoriteStoryModule {}
