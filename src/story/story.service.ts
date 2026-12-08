import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { Story, StoryStyles, AgeGroup, StoryStatus } from '../../generated/prisma';
import { ReplicateService } from 'src/replicate/replicate.service';
import { NotificationService } from 'src/notification/notification.service';
import { R2Service } from 'src/r2/r2.service';

@Injectable()
export class StoryService {
  private readonly logger = new Logger(StoryService.name);

  constructor(
    private prisma: PrismaService,
    private replicateService: ReplicateService,
    private notificationService: NotificationService,
    private r2Service: R2Service,
  ) { }

  async createStory(
    userId: number,
    title: string,
    prompt: string,
    numberOfPages: number,
    style: StoryStyles = StoryStyles.UNDEFINED,
    language = 'french',
    characterIds?: number[],
    ageGroup: AgeGroup = AgeGroup.PRESCHOOL,
    isShared = false,
  ) {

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

    // ✅ Récupérer les personnages si fournis
    let providedCharacters: { name: string; description: string; type?: string }[] = [];
    if (characterIds && characterIds.length > 0) {
      const characters = await this.prisma.character.findMany({
        where: { id: { in: characterIds } },
      });

      // Vérifier que tous les personnages existent
      if (characters.length !== characterIds.length) {
        throw new NotFoundException('Un ou plusieurs personnages introuvables');
      }

      // Vérifier que tous les personnages appartiennent à l'utilisateur
      const unauthorizedCharacter = characters.find(c => c.userId !== userId);
      if (unauthorizedCharacter) {
        throw new ForbiddenException('Un ou plusieurs personnages ne vous appartiennent pas');
      }

      // ✅ Construire les objets personnages avec nom, description et type
      providedCharacters = characters.map(character => ({
        name: character.name,
        description: this.buildCharacterDescription(character),
        type: character.type,
      }));
    }

    // Créer l'histoire avec status PENDING
    const story = await this.prisma.story.create({
      data: {
        title,
        userId,
        style,
        ageGroup,
        language,
        numberOfPages,
        isShared,
        status: StoryStatus.PENDING,
        prompt,
        characters: characterIds && characterIds.length > 0 ? {
          create: characterIds.map(characterId => ({ characterId })),
        } : undefined,
      },
    });

    // 💰 Décrémenter le storyCoin AVANT la génération (anti double-dépense)
    // Sera remboursé si la génération échoue
    await this.prisma.user.update({
      where: { id: userId },
      data: { storyCoin: { decrement: 1 } },
    });

    // 🚀 Lancer la génération en background (fire-and-forget)
    this.processStoryGeneration(
      story.id, userId, title, prompt, numberOfPages,
      style, language, providedCharacters, ageGroup, isShared,
    ).catch(err => {
      this.logger.error(`❌ Story #${story.id} erreur non-catchée: ${err.message}`);
    });

    // Retourner immédiatement
    return {
      storyId: story.id,
      status: 'PENDING',
    };
  }

  /**
   * Génération async de la story (fire-and-forget)
   * Gère les retries, le status et le remboursement en cas d'échec
   */
  private async processStoryGeneration(
    storyId: number,
    userId: number,
    title: string,
    prompt: string,
    numberOfPages: number,
    style: StoryStyles,
    language: string,
    providedCharacters: { name: string; description: string; type?: string }[],
    ageGroup: AgeGroup,
    isShared: boolean,
  ): Promise<void> {
    const maxAttempts = 2;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        this.logger.log(`🚀 Story #${storyId} - tentative ${attempt}/${maxAttempts}`);

        // Mettre le status à GENERATING
        await this.prisma.story.update({
          where: { id: storyId },
          data: { status: StoryStatus.GENERATING },
        });

        // Générer l'histoire (texte + images)
        const result = await this.replicateService.generateStory(
          prompt,
          numberOfPages,
          storyId,
          style,
          title,
          language,
          providedCharacters.length > 0 ? providedCharacters : undefined,
          ageGroup,
        );

        // Mettre à jour la story avec coverUrl + description
        await this.prisma.story.update({
          where: { id: storyId },
          data: {
            coverUrl: result.coverUrl,
            description: result.description,
          },
        });

        // Valider et insérer les pages
        const validPages = result.pages.filter((page) => {
          if (!page || typeof page !== 'object') return false;
          if (!page.page || typeof page.page !== 'number') return false;
          if (!page.text || typeof page.text !== 'string') return false;
          if (!page.imageUrl || typeof page.imageUrl !== 'string') return false;
          return true;
        });

        if (validPages.length === 0) {
          throw new Error('Aucune page valide générée');
        }

        this.logger.log(`✅ Story #${storyId} - ${validPages.length} pages valides`);

        await this.prisma.page.createMany({
          data: validPages.map((page) => ({
            storyId,
            imageUrl: page.imageUrl || '',
            pageIndex: page.page,
            text: page.text,
          })),
        });

        // Marquer comme COMPLETED
        await this.prisma.story.update({
          where: { id: storyId },
          data: { status: StoryStatus.COMPLETED },
        });

        // Incrémenter le compteur de stories partagées
        if (isShared) {
          await this.incrementSharedStoriesAndCheckMilestone(userId);
        }

        this.logger.log(`✅ Story #${storyId} terminée avec succès`);
        await this.notificationService.notifyStoryReady(userId, title, storyId);
        return; // Succès, on sort de la boucle

      } catch (error) {
        this.logger.error(`❌ Story #${storyId} tentative ${attempt}/${maxAttempts}: ${error.message}`);

        if (attempt < maxAttempts) {
          // Attente exponentielle avant retry (5s, puis 10s)
          const delay = 5000 * Math.pow(2, attempt - 1);
          this.logger.log(`⏳ Retry dans ${delay / 1000}s...`);
          await new Promise(resolve => setTimeout(resolve, delay));
        } else {
          // Toutes les tentatives échouées
          this.logger.error(`❌ Story #${storyId} échouée définitivement`);

          await this.prisma.story.update({
            where: { id: storyId },
            data: {
              status: StoryStatus.FAILED,
              failureReason: error.message?.substring(0, 500),
            },
          });

          // Rembourser le storyCoin
          await this.prisma.user.update({
            where: { id: userId },
            data: { storyCoin: { increment: 1 } },
          });

          this.logger.log(`💰 Remboursement 1 storyCoin pour user #${userId} (story #${storyId} échouée)`);
          await this.notificationService.notifyStoryFailed(userId, title, storyId);
        }
      }
    }
  }

  // Récupérer le status de génération d'une story
  async getStoryStatus(storyId: number, userId: number) {
    const story = await this.prisma.story.findUnique({
      where: { id: storyId },
      select: {
        id: true,
        status: true,
        title: true,
        coverUrl: true,
        failureReason: true,
        userId: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    if (!story) {
      throw new NotFoundException(`Story #${storyId} introuvable`);
    }

    if (story.userId !== userId) {
      throw new ForbiddenException('Vous n\'avez pas accès à cette histoire');
    }

    return {
      storyId: story.id,
      status: story.status,
      title: story.title,
      coverUrl: story.coverUrl,
      failureReason: story.failureReason,
      createdAt: story.createdAt,
      updatedAt: story.updatedAt,
    };
  }

  async findOne(storyId: number, userId: number): Promise<Story | null> {
    // Vérif d'accès avec requête légère
    const access = await this.prisma.story.findUnique({
      where: { id: storyId },
      select: {
        userId: true,
        isShared: true,
        groupStories: {
          select: { group: { select: { members: { select: { userId: true } } } } },
        },
      },
    });

    if (!access) {
      throw new NotFoundException(`Story avec l'ID ${storyId} introuvable`);
    }

    const isOwner = access.userId === userId;
    const isPublic = access.isShared;
    const isInSharedGroup = access.groupStories.some((gs) =>
      gs.group.members.some((member) => member.userId === userId)
    );

    if (!isOwner && !isPublic && !isInSharedGroup) {
      throw new ForbiddenException('Vous n\'avez pas accès à cette histoire');
    }

    // Fetch complet sans groupStories
    return this.prisma.story.findUnique({
      where: { id: storyId },
      include: {
        pages: { orderBy: { pageIndex: 'asc' } },
        _count: { select: { favoriteBy: true } },
        favoriteBy: { where: { userId } },
        user: {
          select: {
            id: true,
            profil: { select: { name: true } },
          },
        },
      },
    });
  }

  /**
   * Récupère une story partagée (publique ou dans un groupe commun)
   */
  async findOneShared(storyId: number, userId: number): Promise<Story | null> {
    // Vérif d'accès avec requête légère
    const access = await this.prisma.story.findUnique({
      where: { id: storyId },
      select: {
        userId: true,
        isShared: true,
        groupStories: {
          select: { group: { select: { members: { select: { userId: true } } } } },
        },
      },
    });

    if (!access) {
      throw new NotFoundException(`Story avec l'ID ${storyId} introuvable`);
    }

    const isOwner = access.userId === userId;
    const isPublic = access.isShared;
    const isInSharedGroup = access.groupStories.some((gs) =>
      gs.group.members.some((member) => member.userId === userId)
    );

    if (!isOwner && !isPublic && !isInSharedGroup) {
      throw new ForbiddenException('Vous n\'avez pas accès à cette histoire');
    }

    // Fetch complet sans groupStories
    return this.prisma.story.findUnique({
      where: { id: storyId },
      include: {
        characters: { include: { character: true } },
        _count: { select: { favoriteBy: true } },
        favoriteBy: { where: { userId } },
        pages: { orderBy: { pageIndex: 'asc' } },
        user: {
          select: {
            id: true,
            profil: { select: { name: true } },
          },
        },
      },
    });
  }

  async remove(storyId: number, userId: number): Promise<Story> {
    // Récupérer l'histoire pour vérifier son statut
    const story = await this.prisma.story.findUnique({
      where: { id: storyId },
    });

    if (!story) {
      throw new NotFoundException('Histoire introuvable');
    }

    // Vérifier que l'histoire appartient à l'utilisateur
    if (story.userId !== userId) {
      throw new ForbiddenException('Non autorisé à supprimer cette histoire');
    }

    // ✅ Si l'histoire est partagée : soft delete (elle reste visible publiquement)
    if (story.isShared) {
      await Promise.all([
        this.prisma.favoriteStory.deleteMany({ where: { storyId, userId } }),
        this.prisma.groupStory.deleteMany({ where: { storyId } }),
      ]);

      const updatedStory = await this.prisma.story.update({
        where: { id: storyId },
        data: { isDeletedByOwner: true },
      });

      return updatedStory;
    }

    // ✅ Si l'histoire n'est pas partagée : hard delete
    await this.prisma.page.deleteMany({ where: { storyId } });

    const deletedStory = await this.prisma.story.delete({
      where: { id: storyId },
    });

    this.r2Service.deletePrefix(`story_${storyId}/`);

    return deletedStory;
  }

  async findAllShared() {
    return this.prisma.story.findMany({
      where: { isShared: true, status: StoryStatus.COMPLETED, canBeShared: true },
      select: {
        id: true,
        title: true,
        description: true,
        coverUrl: true,
        isShared: true,
        createdAt: true,
        ageGroup: true,
        language: true,
        style: true,
        numberOfPages: true,
        characters: {
          select: {
            character: {
              select: {
                id: true,
                name: true,
                skinColor: true,
                hairColor: true,
                eyeColor: true,
                gender: true,
                imageUrl: true,
                type: true,
                animalType: true,
              },
            },
          },
        },
        user: {
          select: {
            id: true,
            profil: {
              select: {
                name: true,
              },
            },
          },
        },
        _count: {
          select: {
            favoriteBy: true, // ✅ favoriteCount
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findFavoriteShared() {
    return this.prisma.story.findMany({
      where: { isShared: true, status: StoryStatus.COMPLETED, canBeShared: true },
      select: {
        id: true,
        title: true,
        description: true,
        coverUrl: true,
        isShared: true,
        createdAt: true,
        ageGroup: true,
        language: true,
        style: true,
        numberOfPages: true,
        characters: {
          select: {
            character: {
              select: {
                id: true,
                name: true,
                skinColor: true,
                hairColor: true,
                eyeColor: true,
                gender: true,
                imageUrl: true,
                type: true,
                animalType: true,
              },
            },
          },
        },
        user: {
          select: {
            id: true,
            profil: {
              select: {
                name: true,
              },
            },
          },
        },
        _count: {
          select: {
            favoriteBy: true,
          },
        },
      },
      orderBy: { favoriteBy: { _count: 'desc' } },
      take: 10,
    });
  }

  /**
   * Récupère toutes les histoires d'un utilisateur via son userId
   * Exclut les histoires marquées comme supprimées par le propriétaire
   */
  async findAllByUserId(userId: number) {
    return this.prisma.story.findMany({
      where: {
        userId,
        isDeletedByOwner: false,
      },
      select: {
        id: true,
        title: true,
        description: true,
        coverUrl: true,
        isShared: true,
        ageGroup: true,
        createdAt: true,
        language: true,
        style: true,
        numberOfPages: true,
        status: true,
        user: {
          select: {
            id: true,
            profil: {
              select: {
                name: true,
              },
            },
          },
        },
        characters: {
          select: {
            character: {
              select: {
                id: true,
                name: true,
                imageUrl: true,
                type: true,
                skinColor: true,
                gender: true,
                hairColor: true,
                eyeColor: true,
                animalType: true,
              },
            },
          },
        },
        _count: {
          select: {
            favoriteBy: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
 * Récupérer les groupes où une histoire est partagée
 * (seulement les groupes dont l'utilisateur est membre)
 */async getStoryGroups(storyId: number, userId: number) {
    // Vérifier que l'histoire existe et appartient à l'utilisateur
    const story = await this.prisma.story.findUnique({
      where: { id: storyId },
    });

    if (!story) {
      throw new NotFoundException('Histoire non trouvée');
    }

    if (story.userId !== userId) {
      throw new ForbiddenException('Vous n\'avez pas accès à cette histoire');
    }

    // Récupérer les groupes où cette histoire est partagée
    // via la table de jointure GroupStory
    const groups = await this.prisma.group.findMany({
      where: {
        stories: {
          some: {
            storyId: storyId, // GroupStory.storyId
          },
        },
        members: {
          some: {
            userId: userId, // L'utilisateur doit être membre du groupe
          },
        },
      },
      select: {
        id: true,
        name: true,
        _count: {
          select: {
            members: true,
          },
        },
      },
    });

    return groups;
  }



  /**
   * Partage une histoire de façon définitive (false → true uniquement)
   * Une fois partagée, une histoire ne peut plus être dé-partagée
   */
  async toggleShared(storyId: number, userId: number) {
    // Vérifier que l'histoire appartient à l'utilisateur
    const story = await this.prisma.story.findUnique({
      where: { id: storyId },
    });

    if (!story) {
      throw new NotFoundException('Histoire introuvable');
    }

    // Vérifier que l'histoire appartient bien à l'utilisateur
    if (story.userId !== userId) {
      throw new ForbiddenException('Non autorisé à modifier cette histoire');
    }

    // ✅ Si déjà partagée, on ne peut plus revenir en arrière
    if (story.isShared) {
      throw new ForbiddenException('Cette histoire est déjà partagée. Le partage est définitif.');
    }

    // Partager l'histoire (définitif)
    const updatedStory = await this.prisma.story.update({
      where: { id: storyId },
      data: { isShared: true },
      include: {
        pages: { orderBy: { pageIndex: 'asc' } },
        user: {
          select: {
            id: true,
            profil: { select: { name: true, imageUrl: true } },
          },
        },
      },
    });

    // ✅ Incrémenter le compteur de stories partagées
    await this.incrementSharedStoriesAndCheckMilestone(userId);

    return {
      story: updatedStory,
      challengesUnlocked: [],
      coinsEarned: 0,
    };
  }

  /**
   * Crée une histoire fictive sans appeler les IA — pour les sessions de test.
   * Toujours la même histoire avec des pages et images en dur.
   * Pas de déduction de StoryCoin.
   */
  async createTestStory(
    userId: number,
    title: string,
    prompt: string,
    style: StoryStyles = StoryStyles.UNDEFINED,
    language = 'french',
    characterIds?: number[],
    ageGroup: AgeGroup = AgeGroup.PRESCHOOL,
    isShared = false,
  ) {
    const R2_URL = process.env.R2_PUBLIC_URL;
    const HARDCODED_COVER = `${R2_URL}/story_82/cover.webp`;
    const isFrench = language === 'french';

    const HARDCODED_DESCRIPTION = isFrench
      ? "Rejoignez Mimi et Cookie dans une aventure magique ! Randonnez, découvrez des secrets et dénichez la fleur qui illuminera la vallée !"
      : "Join Mimi and Cookie on a magical adventure! Hike, discover secrets, and find the flower that will light up the valley!";

    const HARDCODED_PAGES = isFrench ? [
      { text: "Un matin ensoleillé, Cookie et Mimi se préparent pour leur randonnée en montagne, impatients de découvrir de nouveaux horizons.", imageUrl: `${R2_URL}/story_82/page_1.webp` },
      { text: "« Je sens que cette journée va être incroyable ! » s'exclame Cookie. Il sourit avec enthousiasme.", imageUrl: `${R2_URL}/story_82/page_2.webp` },
      { text: "Ils commencent à grimper la montagne, admirant le paysage magnifique tout autour d'eux, chaque pas les rapprochant de leur but.", imageUrl: `${R2_URL}/story_82/page_3.webp` },
      { text: "« Regarde cette grotte ! » s'écrie Mimi en pointant vers une ouverture mystérieuse dans la roche. Cookie acquiesce avec curiosité.", imageUrl: `${R2_URL}/story_82/page_4.webp` },
      { text: "Entrant dans la grotte, ils découvrent des cristaux brillants qui scintillent comme des étoiles au plafond obscur.", imageUrl: `${R2_URL}/story_82/page_5.webp` },
      { text: "« Ça brille tellement ! » murmure Cookie émerveillé. Mimi acquiesce avec un grand sourire.", imageUrl: `${R2_URL}/story_82/page_6.webp` },
      { text: "Soudain, Cookie flaire une piste mystérieuse menant vers un lac caché derrière les arbres. « Suis-moi ! » dit-il avec détermination.", imageUrl: `${R2_URL}/story_82/page_7.webp` },
      { text: "« Regarde ce lac ! » s'exclame Mimi émerveillée. Leurs yeux brillent devant la beauté du paysage.", imageUrl: `${R2_URL}/story_82/page_8.webp` },
      { text: "« Bonjour jeunes aventuriers ! » dit une voix sage soudainement près du lac.", imageUrl: `${R2_URL}/story_82/page_9.webp` },
      { text: "« Vous devez retrouver une fleur magique au sommet de la montagne » explique la voix avec sagesse. Les deux amis acquiescent sérieusement.", imageUrl: `${R2_URL}/story_82/page_10.webp` },
      { text: "« Ensemble nous pouvons réussir cette mission ! » dit Cookie avec détermination. Mimi sourit et lui prend la main.", imageUrl: `${R2_URL}/story_82/page_11.webp` },
      { text: "« Nous avons trouvé la fleur magique ! » crie Mimi joyeusement en tenant la fleur brillante. Cookie sourit fièrement à ses côtés.", imageUrl: `${R2_URL}/story_82/page_12.webp` },
    ] : [
      { text: "On a sunny morning, Cookie and Mimi get ready for their mountain hike, eager to discover new horizons.", imageUrl: `${R2_URL}/story_82/page_1.webp` },
      { text: '"I have a feeling this day is going to be amazing!" exclaims Cookie. He smiles with excitement.', imageUrl: `${R2_URL}/story_82/page_2.webp` },
      { text: "They start climbing the mountain, admiring the magnificent landscape around them, each step bringing them closer to their goal.", imageUrl: `${R2_URL}/story_82/page_3.webp` },
      { text: '"Look at that cave!" cries Mimi, pointing to a mysterious opening in the rock. Cookie nods with curiosity.', imageUrl: `${R2_URL}/story_82/page_4.webp` },
      { text: "Entering the cave, they discover sparkling crystals that shimmer like stars on the dark ceiling.", imageUrl: `${R2_URL}/story_82/page_5.webp` },
      { text: '"It shines so bright!" whispers Cookie in wonder. Mimi nods with a big smile.', imageUrl: `${R2_URL}/story_82/page_6.webp` },
      { text: 'Suddenly, Cookie sniffs out a mysterious trail leading to a hidden lake behind the trees. "Follow me!" he says with determination.', imageUrl: `${R2_URL}/story_82/page_7.webp` },
      { text: '"Look at that lake!" exclaims Mimi in awe. Their eyes shine at the beauty of the scenery.', imageUrl: `${R2_URL}/story_82/page_8.webp` },
      { text: '"Hello, young adventurers!" says a wise voice suddenly near the lake.', imageUrl: `${R2_URL}/story_82/page_9.webp` },
      { text: '"You must find a magical flower at the top of the mountain," the voice explains wisely. The two friends nod seriously.', imageUrl: `${R2_URL}/story_82/page_10.webp` },
      { text: '"Together we can complete this mission!" says Cookie with determination. Mimi smiles and takes his hand.', imageUrl: `${R2_URL}/story_82/page_11.webp` },
      { text: '"We found the magical flower!" cries Mimi joyfully, holding the glowing flower. Cookie smiles proudly by her side.', imageUrl: `${R2_URL}/story_82/page_12.webp` },
    ];

    // Validation minimale des personnages (évite les erreurs FK)
    if (characterIds && characterIds.length > 0) {
      const characters = await this.prisma.character.findMany({
        where: { id: { in: characterIds } },
        select: { id: true, userId: true },
      });
      if (characters.length !== characterIds.length) {
        throw new NotFoundException('Un ou plusieurs personnages introuvables');
      }
      const unauthorized = characters.find(c => c.userId !== userId);
      if (unauthorized) {
        throw new ForbiddenException('Un ou plusieurs personnages ne vous appartiennent pas');
      }
    }

    // Créer la story directement en COMPLETED (pas de PENDING, pas d'IA)
    const story = await this.prisma.story.create({
      data: {
        title,
        userId,
        style,
        ageGroup,
        language,
        numberOfPages: 13,
        isShared,
        status: StoryStatus.COMPLETED,
        prompt,
        coverUrl: HARDCODED_COVER,
        description: HARDCODED_DESCRIPTION,
        characters: characterIds && characterIds.length > 0 ? {
          create: characterIds.map(characterId => ({ characterId })),
        } : undefined,
      },
    });

    // Toujours 13 pages peu importe ce qui est envoyé depuis le front
    const pagesToCreate = Array.from({ length: 13 }, (_, i) => {
      const hardcoded = HARDCODED_PAGES[i % HARDCODED_PAGES.length];
      return {
        storyId: story.id,
        pageIndex: i + 1,
        text: hardcoded.text,
        imageUrl: hardcoded.imageUrl,
      };
    });

    await this.prisma.page.createMany({ data: pagesToCreate });

    this.logger.log(`🧪 Test story #${story.id} créée en dur pour user #${userId}`);

    return { storyId: story.id, status: 'COMPLETED' };
  }

  private async incrementSharedStoriesAndCheckMilestone(userId: number): Promise<void> {
    const updatedUser = await this.prisma.user.update({
      where: { id: userId },
      data: { sharedStories: { increment: 1 } },
      select: { sharedStories: true },
    });

    if (updatedUser.sharedStories % 10 === 0) {
      await this.prisma.user.update({
        where: { id: userId },
        data: { storyCoin: { increment: 1 } },
      });
      this.logger.log(`🎉 User #${userId} atteint ${updatedUser.sharedStories} stories partagées → +1 storyCoin`);
    }
  }

  /**
   * Construit une description du personnage pour l'IA d'image
   * ⚠️ Description utilisateur EN PREMIER + type simple (human / animalType)
   */
  private buildCharacterDescription(character: any): string {
    const parts: string[] = [];

    // 1. ⚠️ Description utilisateur EN PREMIER — telle quelle, peu importe la langue
    if (character.description) {
      parts.push(character.description);
    }

    // 2. Identifier simplement le type — l'IA sait dessiner un chien ou un humain
    if (character.type === 'HUMAN') {
      let ageLabel = 'person';
      if (character.age) {
        if (character.age <= 2) ageLabel = 'baby';
        else if (character.age <= 5) ageLabel = 'young child';
        else if (character.age <= 12) ageLabel = 'child';
        else if (character.age <= 17) ageLabel = 'teenager';
        else if (character.age <= 30) ageLabel = 'young adult';
        else if (character.age <= 60) ageLabel = 'adult';
        else ageLabel = 'elderly person';
      }
      parts.push(`human ${ageLabel}${character.age ? ` (${character.age} years old)` : ''}${character.gender ? `, ${character.gender}` : ''}`);

      const appearance: string[] = [];
      if (character.skinColor) appearance.push(`${character.skinColor} skin`);
      if (character.hairColor) appearance.push(`${character.hairColor} hair`);
      if (character.eyeColor) appearance.push(`${character.eyeColor} eyes`);
      if (appearance.length > 0) parts.push(appearance.join(', '));
      if (character.clothing) parts.push(`wearing ${character.clothing}`);

    } else if (character.type === 'ANIMAL') {
      const animalType = character.animalType || 'animal';
      const animalAgeMap: Record<string, string> = {
        YOUNG: 'young',
        ADULT: 'adult',
        OLD: 'elderly',
      };
      const ageStr = character.animalAge ? `${animalAgeMap[character.animalAge] || character.animalAge} ` : '';
      parts.push(`a real ${ageStr}${animalType}${character.gender ? `, ${character.gender}` : ''}, not anthropomorphic`);
      if (character.furColor) parts.push(`${character.furColor} fur`);
    }

    return parts.join(', ');
  }
}
