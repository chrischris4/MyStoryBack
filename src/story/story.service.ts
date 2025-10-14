import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { Prisma, Story } from '../../generated/prisma';
import { OpenAiService } from 'src/openai/openai.service';
import { StabilityAiService } from 'src/stability/stability.service';
import * as fs from 'fs';
import * as path from 'path';

// Inject PrismaService et OpenAiService dans ton service StoryService
@Injectable()
export class StoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly openAi: OpenAiService,
    private stabilityAiService: StabilityAiService,
  ) { }

  async createStoryWithPages(profilId: number, title: string, prompt: string, numberOfPages: number) {
    const pages = await this.openAi.generateStoryWithPages(prompt, numberOfPages);

    const story = await this.prisma.story.create({
      data: {
        title,
        profilId,
      },
    });

    const pageCreations = pages.map((page) =>
      this.prisma.page.create({
        data: {
          storyId: story.id,
          pageIndex: page.page,
          text: page.text,
          imageUrl: page.imageUrl ?? '',
        },
      })
    );

    await Promise.all(pageCreations);

    return this.prisma.story.findUnique({
      where: { id: story.id },
      include: { pages: { orderBy: { pageIndex: 'asc' } } },
    });
  }

  async findAllShared(): Promise<Story[]> {
  return this.prisma.story.findMany({
    where: { isShared: true },
    include: { pages: true, profil: true },
  });
}




  async findAllByProfil(profilId: number): Promise<Story[]> {
    return this.prisma.story.findMany({
      where: { profilId },
      include: { pages: true, profil: true },
    });
  }

  async findAllByUserId(userId: number): Promise<Story[]> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { profil: true },
    });

    if (!user || !user.profil) {
      throw new Error('Profil introuvable pour cet utilisateur');
    }

    return this.findAllByProfil(user.profil.id);
  }



  async findOne(id: number): Promise<Story | null> {
      console.log('🔍 Recherche story ID:', id);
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


  ///////////////STABILITY
  async createStory(profilId: number, title: string, prompt: string, numberOfPages: number) {
    const story = await this.prisma.story.create({
      data: { title, profilId },
    });

    const pages = await this.openAi.generateStoryWithPages(prompt, numberOfPages);

    const pagesWithUrls = await Promise.all(
      pages.map(async (page) => {
        const imageBuffer = await this.stabilityAiService.generateImage(page.imagePrompt);

        const imagesDir = path.resolve('./images');
        if (!fs.existsSync(imagesDir)) fs.mkdirSync(imagesDir);

        const fileName = `story_${story.id}_page_${page.page}.png`;
        const filePath = path.join(imagesDir, fileName);
        fs.writeFileSync(filePath, imageBuffer);

        const imageUrl = `http://192.168.1.95:3000/images/${fileName}`;

        return {
          pageIndex: page.page,
          text: page.text,
          imageUrl,
        };
      }),
    );

    await this.prisma.page.createMany({
      data: pagesWithUrls.map((page) => ({
        storyId: story.id,
        pageIndex: page.pageIndex,
        text: page.text,
        imageUrl: page.imageUrl,
      })),
    });

    return this.prisma.story.findUnique({
      where: { id: story.id },
      include: { pages: { orderBy: { pageIndex: 'asc' } } },
    });
  }

}