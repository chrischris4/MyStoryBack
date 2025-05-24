import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { Prisma, Page } from '../../generated/prisma';


@Injectable()
export class PageService {
  constructor(private prisma: PrismaService) {}

  async create(data: Prisma.PageCreateInput): Promise<Page> {
    return this.prisma.page.create({ data });
  }

  async findAllByStory(storyId: number): Promise<Page[]> {
    return this.prisma.page.findMany({
      where: { storyId },
    });
  }

  async findOne(id: number): Promise<Page | null> {
    return this.prisma.page.findUnique({
      where: { id },
    });
  }

  async update(id: number, data: Prisma.PageUpdateInput): Promise<Page> {
    return this.prisma.page.update({
      where: { id },
      data,
    });
  }

  async remove(id: number): Promise<Page> {
    return this.prisma.page.delete({
      where: { id },
    });
  }
}
