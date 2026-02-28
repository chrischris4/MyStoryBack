import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Delete,
  Patch,
  ParseIntPipe,
  UnauthorizedException
} from '@nestjs/common';
import { StoryService } from './story.service';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
import { StoryStyles, AgeGroup } from 'generated/prisma/client';

@Controller('story')
export class StoryController {
  constructor(private readonly storyService: StoryService) { }

  @Post('test')
  async createTestStory(
    @CurrentUser() user: any,
    @Body() body: {
      title: string;
      prompt: string;
      style?: StoryStyles;
      language?: string;
      characterIds?: number[];
      ageGroup?: AgeGroup;
      isShared?: boolean;
    }
  ) {
    if (!user.userId) throw new UnauthorizedException('Utilisateur non authentifié');

    return this.storyService.createTestStory(
      user.userId,
      body.title,
      body.prompt,
      body.style ?? StoryStyles.UNDEFINED,
      body.language ?? 'french',
      body.characterIds,
      body.ageGroup ?? AgeGroup.PRESCHOOL,
      body.isShared ?? false,
    );
  }

  @Post('create')
  async createStory(
    @CurrentUser() user: any,
    @Body() body: {
      title: string;
      prompt: string;
      numberOfPages: number;
      style?: StoryStyles;
      language?: string;
      characterIds?: number[];
      ageGroup?: AgeGroup;
      isShared?: boolean;
    }
  ) {
    if (!user.userId) throw new UnauthorizedException('Utilisateur non authentifié');

    const numberOfPages = Math.min(body.numberOfPages, 12);

    return this.storyService.createStory(
      user.userId,
      body.title,
      body.prompt,
      numberOfPages,
      body.style ?? StoryStyles.UNDEFINED,
      body.language ?? 'french',
      body.characterIds,
      body.ageGroup ?? AgeGroup.PRESCHOOL,
      body.isShared ?? false,
    );
  }

  @Get()
  findAllByCurrentUser(@CurrentUser() user: any) {
    // console.log(user);
    return this.storyService.findAllByUserId(user.userId);
  }

  @Get('shared')
  async findAllShared() {
    return this.storyService.findAllShared();
  }

  @Get('shared/favorites')
  async findFavoriteShared() {
    return this.storyService.findFavoriteShared();
  }

  @Get(':id/status')
  getStoryStatus(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: any,
  ) {
    if (!user.userId) throw new UnauthorizedException('Utilisateur non authentifié');
    return this.storyService.getStoryStatus(id, user.userId);
  }

  @Get('/detail/:id')
  findOne(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: any,
  ) {
    if (!user.userId) throw new UnauthorizedException('Utilisateur non authentifié');
    return this.storyService.findOne(id, user.userId);
  }

  @Get('/shared/:id')
  findOneShared(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: any,
  ) {
    if (!user.userId) throw new UnauthorizedException('Utilisateur non authentifié');
    return this.storyService.findOneShared(id, user.userId);
  }

  @Get(':id/groups')
  getStoryGroups(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: any,
  ) {
    if (!user.userId) throw new UnauthorizedException('Utilisateur non authentifié');
    return this.storyService.getStoryGroups(id, user.userId);
  }

  // @Post('admin')
  // async createStoryAdmin(
  //   @Body() body: { 
  //     profilId: number; 
  //     prompt: string; 
  //     numberOfPages: number;
  //     useReplicate?: boolean;
  //   }
  // ) {
  //   return this.storyService.createStory(
  //     body.profilId,
  //     body.prompt,
  //     body.numberOfPages,
  //     body.useReplicate ?? true
  //   );
  // }

  @Delete(':id')
  async remove(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: any
  ) {
    if (!user.userId) {
      throw new UnauthorizedException('Utilisateur non authentifié');
    }
    return this.storyService.remove(id, user.userId);
  }

  @Patch(':id/toggle-shared')
  async toggleShared(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: any
  ) {
    if (!user.userId) {
      throw new UnauthorizedException('Utilisateur non authentifié');
    }

    return this.storyService.toggleShared(id, user.userId);
  }
}