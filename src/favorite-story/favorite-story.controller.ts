import { Controller, Get, Post, Delete, Body, UseGuards, Query, ParseIntPipe } from '@nestjs/common';
import { FavoriteStoryService } from './favorite-story.service';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';

@Controller('favorite-story')
export class FavoriteStoryController {
  constructor(private readonly service: FavoriteStoryService) {}

  @Get('me')
  async getMyFavorites(@CurrentUser() user: any) {
    return this.service.findFavoritesByUserId(user.userId);
  }

  @Get('check')
  async isFavorite(
    @Query('storyId', ParseIntPipe) storyId: number,
    @CurrentUser() user: any
  ) {
    const isFavorite = await this.service.isFavorite(user.userId, storyId);
    return { isFavorite };
  }

  @Post()
  async addFavorite(@Body() dto: { storyId: number }, @CurrentUser() user: any) {
    return this.service.addFavorite(user.userId, dto.storyId);
  }

  @Delete()
  async removeFavorite(@Body() dto: { storyId: number }, @CurrentUser() user: any) {
    return this.service.removeFavorite(user.userId, dto.storyId);
  }
}
