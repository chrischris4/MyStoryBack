import { Controller, Get, Post, Delete, Body, UseGuards } from '@nestjs/common';
import { FavoriteStoryService } from './favorite-story.service';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';

@Controller('favorite-story')
export class FavoriteStoryController {
  constructor(private readonly service: FavoriteStoryService) {}

  @Get('me')
  async getMyFavorites(@CurrentUser() user: any) {
    return this.service.findFavoritesByUserId(user.userId);
  }

  @Post()
  async addFavorite(@Body() dto: { storyId: number }, @CurrentUser() user: any) {
    return this.service.addFavorite({
      profilId: user.profilId,
      storyId: dto.storyId,
    });
  }

  @Delete()
  async removeFavorite(@Body() dto: { storyId: number }, @CurrentUser() user: any) {
    return this.service.removeFavorite({
      profilId: user.profilId,
      storyId: dto.storyId,
    });
  }
}
