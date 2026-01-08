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
    userId: number,
    title: string,
    prompt: string,
    numberOfPages: number,
    useReplicate = true // ✅ Par défaut, utilise Replicate (meilleure qualité)
  ) {
    // console.log('🚀 Génération de l\'histoire...');
    // console.log(`📖 Titre: ${title}`);
    // console.log(`📝 Prompt: ${prompt}`);
    // console.log(`🎨 Service utilisé: ${useReplicate ? 'Replicate (SDXL)' : 'Imagen (Vertex AI)'}`);

    // ✅ Vérifier que l'utilisateur a au moins 1 storyCoin
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { storyCoin: true },
    });

    if (!user) {
      throw new Error('Utilisateur introuvable');
    }

    if (user.storyCoin < 1) {
      throw new Error('Solde insuffisant. Vous devez avoir au moins 1 StoryCoin pour créer une histoire.');
    }

    // console.log(`💰 StoryCoin disponibles: ${user.storyCoin}`);

    // 🆔 Créer l'histoire AVANT de générer les images pour avoir un ID unique
    const story = await this.prisma.story.create({
      data: {
        title,
        userId,
      },
    });

    // console.log(`🆔 Histoire créée avec ID: ${story.id}`);

    try {
      // ✅ Choix du service d'images
      const imageService = useReplicate ? this.replicateService : this.geminiService;

      // Génère l'histoire avec le service choisi (passe le storyId pour les noms de fichiers)
      const pages = await imageService.generateStory(prompt, numberOfPages, story.id);

      // Sauvegarde les pages en BDD
      await this.prisma.page.createMany({
        data: pages.map((page) => ({
          storyId: story.id,
          imageUrl: page.imageUrl || '',
          pageIndex: page.page,
          text: page.text,
        })),
      });

      // 💰 Décrémenter 1 storyCoin après la génération réussie
      await this.prisma.user.update({
        where: { id: userId },
        data: { storyCoin: { decrement: 1 } },
      });

      // console.log(`✅ 1 StoryCoin déduit. Nouveau solde: ${user.storyCoin - 1}`);

      // Retourne la story complète avec les pages
      const completeStory = await this.prisma.story.findUnique({
        where: { id: story.id },
        include: { pages: { orderBy: { pageIndex: 'asc' } } },
      });

      // console.log('✅ Story complète créée avec ID:', story.id);
      return completeStory;
    } catch (error) {
      // ❌ En cas d'erreur, supprimer l'histoire créée (rollback manuel)
      console.error('❌ Erreur lors de la génération:', error);
      await this.prisma.story.delete({ where: { id: story.id } }).catch(() => {});
      throw error;
    }
  }

  async findOne(storyId: number): Promise<Story | null> {
    const story = await this.prisma.story.findUnique({
      where: { id: storyId },
      include: {
        pages: { orderBy: { pageIndex: 'asc' } },
        user: {
          include: {
            profil: true,
          },
        },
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
        user: {
          include: {
            profil: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * Récupère toutes les histoires d'un utilisateur via son userId
   */
  async findAllByUserId(userId: number): Promise<Story[]> {
    return this.prisma.story.findMany({
      where: { userId },
      include: {
        pages: { orderBy: { pageIndex: 'asc' } },
        user: {
          include: {
            profil: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * Bascule le statut isShared d'une histoire (true ↔ false)
   */
  async toggleShared(storyId: number, userId: number): Promise<Story> {
    // Vérifier que l'histoire appartient à l'utilisateur
    const story = await this.prisma.story.findUnique({
      where: { id: storyId },
    });

    if (!story) {
      throw new Error('Histoire introuvable');
    }

    // Vérifier que l'histoire appartient bien à l'utilisateur
    if (story.userId !== userId) {
      throw new Error('Non autorisé à modifier cette histoire');
    }

    // Basculer isShared
    return this.prisma.story.update({
      where: { id: storyId },
      data: { isShared: !story.isShared },
      include: {
        pages: { orderBy: { pageIndex: 'asc' } },
        user: {
          include: {
            profil: true,
          },
        },
      },
    });
  }
}


// REPLICATE//////////////////////////////////////////////////////////////////////




