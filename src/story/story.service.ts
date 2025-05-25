import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { Prisma, Story } from '../../generated/prisma';
import { OpenAiService } from 'src/openai/openai.service';

// Inject PrismaService et OpenAiService dans ton service StoryService
@Injectable()
export class StoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly openAi: OpenAiService
  ) {}

  async createStoryWithPages(profilId: number, title: string, prompt: string, numberOfPages: number) {
    // 1. Générer les données : texte + image
    const pages = await this.openAi.generateStoryWithPages(prompt, numberOfPages);

    // 2. Créer la story en base
    const story = await this.prisma.story.create({
      data: {
        title,
        profilId,
      },
    });

    // 3. Créer toutes les pages liées à cette story
    const pageCreations = pages.map((page) =>
      this.prisma.page.create({
        data: {
          storyId: story.id,
          pageIndex: page.page,
          text: page.text,
          imageUrl: page.imageUrl?? ''
        },
      })
    );

    await Promise.all(pageCreations);

    // 4. Retourner la story avec les pages
    return this.prisma.story.findUnique({
      where: { id: story.id },
      include: { pages: { orderBy: { pageIndex: 'asc' } } },
    });
  }


async findAllByProfil(profilId: number): Promise<Story[]> {
  return this.prisma.story.findMany({
    where: { profilId },
    include: { pages: true, profil: true },
  });
}


  async findOne(id: number): Promise<Story | null> {
    return this.prisma.story.findUnique({
      where: { id },
      include: { pages: true, profil: true },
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
