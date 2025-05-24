import { Controller, Get, Post, Body, Param, Patch, Delete } from '@nestjs/common';
import { StoryService } from './story.service';
import { Prisma } from '../../generated/prisma';

@Controller('story')
export class StoryController {
  constructor(private readonly storyService: StoryService) {}

  @Post()
  create(@Body() body: any) {
    return this.storyService.createStory(body);
  }

  @Get()
  findAll() {
    return this.storyService.findAll();
  }

}
