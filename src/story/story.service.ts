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
          imageUrl: page.imageUrl ?? ''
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


 
async createStory(profilId: number, title: string, prompt: string, numberOfPages: number) {
  // 1. Crée la story vide pour récupérer storyId
  const story = await this.prisma.story.create({
    data: { title, profilId },
  });

  // 2. Génère le texte + prompts images avec OpenAI
  const pages = await this.openAi.generateStoryWithPages(prompt, numberOfPages);

  // 3. Pour chaque page, génère l’image et sauvegarde
  const pagesWithUrls = await Promise.all(
    pages.map(async (page) => {
      const imageBuffer = await this.stabilityAiService.generateImage(page.imagePrompt);

      // Prépare un dossier ./images s’il n’existe pas
      const imagesDir = path.resolve('./images');
      if (!fs.existsSync(imagesDir)) fs.mkdirSync(imagesDir);

      // Sauvegarde l’image avec storyId + pageIndex dans le nom
      const fileName = `story_${story.id}_page_${page.page}.png`;
      const filePath = path.join(imagesDir, fileName);
      fs.writeFileSync(filePath, imageBuffer);

      // URL publique (adapter selon ta config serveur)
      const imageUrl = `http://localhost:3000/images/${fileName}`;

      return {
        pageIndex: page.page,
        text: page.text,
        imageUrl,
      };
    }),
  );

  // 4. Crée les pages en base liées à la story
  await this.prisma.page.createMany({
    data: pagesWithUrls.map((page) => ({
      storyId: story.id,
      pageIndex: page.pageIndex,
      text: page.text,
      imageUrl: page.imageUrl,
    })),
  });

  // 5. Retourne la story avec ses pages
  return this.prisma.story.findUnique({
    where: { id: story.id },
    include: { pages: { orderBy: { pageIndex: 'asc' } } },
  });
}

}