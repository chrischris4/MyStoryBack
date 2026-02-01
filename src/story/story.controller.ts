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
import { Story, StoryStyles } from 'generated/prisma/client';

@Controller('story')
export class StoryController {
  constructor(private readonly storyService: StoryService) { }

  @Post('create')
  async createStory(
    @CurrentUser() user: any,
    @Body() body: {
      title: string;
      prompt: string;
      numberOfPages: number;
      style?: StoryStyles;
      language?: string;
      characterId?: number; // ✅ Personnage optionnel
    }
  ) {
    if (!user.userId) throw new UnauthorizedException('Utilisateur non authentifié');

    return this.storyService.createStory(
      user.userId,
      body.title,
      body.prompt,
      body.numberOfPages,
      body.style ?? StoryStyles.UNDEFINED,
      body.language ?? 'french',
      body.characterId, // ✅ Passer le characterId au service
    );
  }

  @Get()
  findAllByCurrentUser(@CurrentUser() user: any) {
    // console.log(user);
    return this.storyService.findAllByUserId(user.userId);
  }

  @Get('shared')
  async findAllShared(): Promise<Story[]> {
    return this.storyService.findAllShared();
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