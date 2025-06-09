import { Controller, Get, Post, Body, Param, Patch, Delete, ParseIntPipe } from '@nestjs/common';
import { StoryService } from './story.service';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';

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

  @Get()
  findAllByCurrentUser(@CurrentUser() user: any) {
    return this.storyService.findAllByProfil(user.profilId);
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

  @Delete(':id')
  async remove(@Param('id', ParseIntPipe) id: number) {
    return this.storyService.remove(id);
  }

}
