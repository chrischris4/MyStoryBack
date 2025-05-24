import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { Prisma, Story } from '../../generated/prisma';

@Injectable()
export class StoryService {
  constructor(private prisma: PrismaService) {}

  async createStory(data: {
  title: string;
  content?: string;
  userId: number;
  pages: { imageUrl: string; text?: string }[];
}) {
  return this.prisma.story.create({
    data: {
      title: data.title,
      content: data.content ?? '',
      userId: data.userId,
      pages: {
        create: data.pages,
      },
    },
    include: {
      pages: true,
    },
  });
}


  async findAll(): Promise<Story[]> {
    return this.prisma.story.findMany({
      include: { pages: true, user: true },
    });
  }

  async findOne(id: number): Promise<Story | null> {
    return this.prisma.story.findUnique({
      where: { id },
      include: { pages: true, user: true },
    });
  }

  async update(id: number, data: Prisma.StoryUpdateInput): Promise<Story> {
    return this.prisma.story.update({
      where: { id },
      data,
    });
  }

  async remove(id: number): Promise<Story> {
    return this.prisma.story.delete({
      where: { id },
    });
  }
}
