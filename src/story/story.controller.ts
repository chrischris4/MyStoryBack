import { Controller, Get, Post, Body, Param, Patch, Delete, ParseIntPipe, UnauthorizedException } from '@nestjs/common';
import { StoryService } from './story.service';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
import { Story } from 'generated/prisma/client';

@Controller('story')
export class StoryController {
  constructor(private readonly storyService: StoryService) { }

  @Post('create')
  async createStory(
    @CurrentUser() user: any,
    @Body() body: { title: string; prompt: string; numberOfPages: number }
  ) {
    if (!user.profilId) throw new UnauthorizedException('Profil introuvable');

    return this.storyService.createStoryWithPages(
      user.profilId,
      body.title,
      body.prompt,
      body.numberOfPages
    );
  }


  @Get()
  findAllByCurrentUser(@CurrentUser() user: any) {
    console.log(user)
    return this.storyService.findAllByUserId(user.userId);
  }

  @Get('shared')
  async findAllShared(): Promise<Story[]> {
    return this.storyService.findAllShared();
  }


  @Get('/detail/:id')
  findOne(@Param('id') id: string) {
      console.log('🎯 ID reçu par l’API :', id);

    return this.storyService.findOne(Number(id));
  }

  @Post()
  async createStory2(@Body() body: { profilId: number; title: string; prompt: string; numberOfPages: number }) {
    return this.storyService.createStory(
      body.profilId,
      body.title,
      body.prompt,
      body.numberOfPages
    );
  }

  @Delete(':id')
  async remove(@Param('id', ParseIntPipe) id: number) {
    return this.storyService.remove(id);
  }

}
