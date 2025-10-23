// import { Injectable } from '@nestjs/common';
// import { PrismaService } from '../prisma/prisma.service';
// import { Prisma, Story } from '../../generated/prisma';
// import { GeminiService } from 'src/gemini/gemini.service';

// @Injectable()
// export class StoryService {
//   constructor(
//     private readonly prisma: PrismaService,
//     private readonly geminiService: GeminiService,
//   ) { }

//   /**
//    * Crée une histoire avec texte + images
//    */
//   async createStory(profilId: number, title: string, prompt: string, numberOfPages: number) {
//     // 1️⃣ Crée l'entrée Story
//     const story = await this.prisma.story.create({
//       data: { title, profilId },
//     });

//     // 2️⃣ Génère texte + images (tout est fait dans GeminiService maintenant)
//     console.log('🚀 Génération de l\'histoire...');
//     const pages = await this.geminiService.generateStory(prompt, numberOfPages);

//     // 3️⃣ Crée les pages dans la DB (les images sont déjà générées et sauvegardées)
//     await this.prisma.page.createMany({
//       data: pages.map((page) => ({
//         storyId: story.id,
//         pageIndex: page.page,
//         text: page.text,
//         imageUrl: page.imageUrl || "",
//       })),
//     });

//     // 4️⃣ Retourne la story complète avec pages ordonnées
//     return this.prisma.story.findUnique({
//       where: { id: story.id },
//       include: { pages: { orderBy: { pageIndex: 'asc' } } },
//     });
//   }

import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { GeminiService } from '../gemini/gemini.service';
import { Prisma, Story } from '../../generated/prisma';
import { ReplicateService } from 'src/replicate/replicate.service';

@Injectable()
export class StoryService {
  constructor(
    private prisma: PrismaService,
    private geminiService: GeminiService,
    private replicateService: ReplicateService, // ✅ Nouveau service
  ) {}

  async createStory(
    profilId: number,
    title: string,
    prompt: string,
    numberOfPages: number,
    useReplicate = true // ✅ Par défaut, utilise Replicate (meilleure qualité)
  ) {
    console.log('🚀 Génération de l\'histoire...');
    console.log(`📖 Titre: ${title}`);
    console.log(`📝 Prompt: ${prompt}`);
    console.log(`🎨 Service utilisé: ${useReplicate ? 'Replicate (SDXL)' : 'Imagen (Vertex AI)'}`);

    // ✅ Choix du service d'images
    const imageService = useReplicate ? this.replicateService : this.geminiService;

    // Génère l'histoire avec le service choisi
    const pages = await imageService.generateStory(prompt, numberOfPages);

    // Sauvegarde en BDD
    const story = await this.prisma.story.create({
      data: {
        title,
        profilId,
        pages: {
          create: pages.map((page) => ({
            imageUrl: page.imageUrl || '',
            pageIndex: page.page,
            text: page.text,
          })),
        },
      },
      include: { pages: true },
    });

    console.log('✅ Story créée avec ID:', story.id);
    return story;
  }

  async findOne(storyId: number): Promise<Story | null> {
    const story = await this.prisma.story.findUnique({
      where: { id: storyId },
      include: {
        pages: { orderBy: { pageIndex: 'asc' } },
        profil: true,
      },
    });

    if (!story) {
      throw new Error(`Story avec l'ID ${storyId} introuvable`);
    }

    return story;
  }

  async remove(storyId: number): Promise<Story> {
    // Supprime les pages associées
    await this.prisma.page.deleteMany({
      where: { storyId },
    });

    const story = await this.prisma.story.delete({
      where: { id: storyId },
    });

    return story;
  }

  async findAllShared(): Promise<Story[]> {
    return this.prisma.story.findMany({
      where: { isShared: true },
      include: {
        pages: { orderBy: { pageIndex: 'asc' } },
        profil: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * Récupère toutes les histoires d'un utilisateur via son userId
   */
  async findAllByUserId(userId: number): Promise<Story[]> {
    const userWithProfil = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { profil: true },
    });

    if (!userWithProfil || !userWithProfil.profil) {
      throw new Error('Profil introuvable pour cet utilisateur');
    }

    return this.prisma.story.findMany({
      where: { profilId: userWithProfil.profil.id },
      include: {
        pages: { orderBy: { pageIndex: 'asc' } },
        profil: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }
}


// REPLICATE//////////////////////////////////////////////////////////////////////




