import { Controller, Get, Post, Body, Param, Patch, Delete } from '@nestjs/common';
import { StoryService } from './story.service';
import { Prisma } from '../../generated/prisma';
import { CreateStoryDto } from './dto/create-story.dto';

@Controller('story')
export class StoryController {
  constructor(private readonly storyService: StoryService) { }

  @Post('create')
  async createStory(@Body() body: { profilId: number; title: string; prompt: string; numberOfPages: number }) {
    return this.storyService.createStoryWithPages(
      body.profilId,
      body.title,
      body.prompt,
      body.numberOfPages
    );
  }

  @Get('/:profilId')
  findAllByProfil(@Param('profilId') profilId: string) {
    return this.storyService.findAllByProfil(Number(profilId));
  }

  @Get('/detail/:id')
  findOne(@Param('id') id: string) {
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
}
