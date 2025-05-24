import { Controller, Get, Post, Body, Param, Patch, Delete } from '@nestjs/common';
import { PageService } from './page.service';
import { Prisma } from '../../generated/prisma';

@Controller('page')
export class PageController {
  constructor(private readonly pageService: PageService) {}

  @Post()
  create(@Body() data: Prisma.PageCreateInput) {
    return this.pageService.create(data);
  }

  @Get('story/:storyId')
  findAllByStory(@Param('storyId') storyId: string) {
    return this.pageService.findAllByStory(+storyId);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.pageService.findOne(+id);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() data: Prisma.PageUpdateInput) {
    return this.pageService.update(+id, data);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.pageService.remove(+id);
  }
}
