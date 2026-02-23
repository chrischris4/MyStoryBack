import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { Story, StoryStyles, AgeGroup, StoryStatus } from '../../generated/prisma';
import { ChallengeService } from 'src/challenge/challenge.service';
import { ReplicateService } from 'src/replicate/replicate.service';

@Injectable()
export class StoryService {
  private readonly logger = new Logger(StoryService.name);

  constructor(
    private prisma: PrismaService,
    private replicateService: ReplicateService,
    private challengeService: ChallengeService,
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
  ) {

    // ✅ Vérifier que l'utilisateur a au moins 1 storyCoin
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { storyCoin: true, _count: { select: { stories: true } } },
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

    // ✅ Première story = partagée par défaut
    const isFirstStory = user._count.stories === 0;

    // Créer l'histoire avec status PENDING
    const story = await this.prisma.story.create({
      data: {
        title,
        userId,
        style,
        ageGroup,
        language,
        numberOfPages,
        isShared: isFirstStory,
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
      style, language, providedCharacters, ageGroup, isFirstStory,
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
    isFirstStory: boolean,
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

        // Vérifier les challenges si première story
        if (isFirstStory) {
          await this.challengeService.checkAndUnlockChallenges(userId);
        }

        this.logger.log(`✅ Story #${storyId} terminée avec succès`);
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
    const story = await this.prisma.story.findUnique({
      where: { id: storyId },
      include: {
        pages: { orderBy: { pageIndex: 'asc' } },
        _count: {
          select: {
            favoriteBy: true,
          },
        },
        favoriteBy: {
          where: { userId: userId },
        },
        user: {
          select: {
            id: true,
            profil: {
              select: {
                name: true,
              }
            }
          }
        },
        groupStories: {
          include: {
            group: {
              include: {
                members: true,
              },
            },
          },
        },
      },
    });

    if (!story) {
      throw new NotFoundException(`Story avec l'ID ${storyId} introuvable`);
    }

    // Propriétaire → toujours OK
    if (story.userId === userId) {
      return story;
    }

    // Story partagée publiquement → OK
    if (story.isShared) {
      return story;
    }

    // Membre d'un groupe où la story est partagée → OK
    const isInSharedGroup = story.groupStories.some((gs) =>
      gs.group.members.some((member) => member.userId === userId)
    );

    if (isInSharedGroup) {
      return story;
    }

    throw new ForbiddenException('Vous n\'avez pas accès à cette histoire');
  }

  /**
   * Récupère une story partagée (publique ou dans un groupe commun)
   */
  async findOneShared(storyId: number, userId: number): Promise<Story | null> {
    const story = await this.prisma.story.findUnique({
      where: { id: storyId },
      include: {
        characters: {
          include: {
            character: true,
          },
        },
        _count: {
          select: {
            favoriteBy: true,
          },
        },
        favoriteBy: {
          where: { userId: userId },
        }, pages: { orderBy: { pageIndex: 'asc' } },
        user: {
          select: {
            id: true,
            profil: {
              select: {
                name: true,
              }
            }
          }
        },
        groupStories: {
          include: {
            group: {
              include: {
                members: true,
              },
            },
          },
        },
      },
    });

    if (!story) {
      throw new NotFoundException(`Story avec l'ID ${storyId} introuvable`);
    }

    // Si c'est sa propre story, OK
    if (story.userId === userId) {
      return story;
    }

    // Si la story est partagée publiquement, OK
    if (story.isShared) {
      return story;
    }

    // Vérifier si l'utilisateur est dans un groupe où cette story est partagée
    const isInSharedGroup = story.groupStories.some((gs) =>
      gs.group.members.some((member) => member.userId === userId)
    );

    if (isInSharedGroup) {
      return story;
    }

    throw new ForbiddenException('Vous n\'avez pas accès à cette histoire');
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
      // Supprimer des favoris du créateur
      await this.prisma.favoriteStory.deleteMany({
        where: { storyId, userId },
      });

      // Marquer comme supprimée par le propriétaire
      const updatedStory = await this.prisma.story.update({
        where: { id: storyId },
        data: { isDeletedByOwner: true },
      });

      return updatedStory;
    }

    // ✅ Si l'histoire n'est pas partagée : hard delete
    // Supprime les pages associées
    await this.prisma.page.deleteMany({
      where: { storyId },
    });

    const deletedStory = await this.prisma.story.delete({
      where: { id: storyId },
    });

    return deletedStory;
  }

  async findAllShared() {
    return this.prisma.story.findMany({
      where: { isShared: true, status: StoryStatus.COMPLETED },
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
          include: {
            profil: true,
          },
        },
      },
    });

    // ✅ Vérifier les challenges maintenant que la story est partagée
    const challengeResult = await this.challengeService.checkAndUnlockChallenges(userId);

    return {
      story: updatedStory,
      challengesUnlocked: challengeResult?.unlockedChallenges || [],
      coinsEarned: challengeResult?.totalReward || 0,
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
    numberOfPages: number,
    style: StoryStyles = StoryStyles.UNDEFINED,
    language = 'french',
    characterIds?: number[],
    ageGroup: AgeGroup = AgeGroup.PRESCHOOL,
  ) {
    const HARDCODED_COVER = 'https://picsum.photos/seed/mystory-cover/768/1024';
    const HARDCODED_DESCRIPTION = "Il était une fois une merveilleuse aventure dans un monde enchanté, où tout était possible et la magie flottait dans l'air.";

    const HARDCODED_PAGES = [
      { text: "Il était une fois, dans une grande forêt enchantée, un petit lapin curieux nommé Léo.", imageUrl: 'https://picsum.photos/seed/mystory-p1/1280/720' },
      { text: "Un matin, Léo découvrit une mystérieuse porte cachée derrière un vieux chêne.", imageUrl: 'https://picsum.photos/seed/mystory-p2/1280/720' },
      { text: "De l'autre côté de la porte se trouvait un jardin rempli de fleurs lumineuses.", imageUrl: 'https://picsum.photos/seed/mystory-p3/1280/720' },
      { text: "Une petite fée apparut et dit : « Bienvenue, Léo ! Je t'attendais. »", imageUrl: 'https://picsum.photos/seed/mystory-p4/1280/720' },
      { text: "Ensemble, ils traversèrent la rivière arc-en-ciel sur un bateau de feuilles.", imageUrl: 'https://picsum.photos/seed/mystory-p5/1280/720' },
      { text: "Au sommet de la colline dorée, ils trouvèrent un coffre plein de bonbons magiques.", imageUrl: 'https://picsum.photos/seed/mystory-p6/1280/720' },
      { text: "Chaque bonbon avait un goût différent : fraise, citron, myrtille et vanille.", imageUrl: 'https://picsum.photos/seed/mystory-p7/1280/720' },
      { text: "Le soir venu, les étoiles formèrent des animaux dans le ciel pour les guider.", imageUrl: 'https://picsum.photos/seed/mystory-p8/1280/720' },
      { text: "Léo et la fée dansèrent sous la lune jusqu'à ce que la nuit soit toute noire.", imageUrl: 'https://picsum.photos/seed/mystory-p9/1280/720' },
      { text: "Au matin, Léo retrouva son chemin grâce à la carte tracée par les étoiles.", imageUrl: 'https://picsum.photos/seed/mystory-p10/1280/720' },
      { text: "Il rentra chez lui le cœur plein de joie et de souvenirs merveilleux.", imageUrl: 'https://picsum.photos/seed/mystory-p11/1280/720' },
      { text: "Et depuis ce jour, Léo savait que la magie existait vraiment. Fin.", imageUrl: 'https://picsum.photos/seed/mystory-p12/1280/720' },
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
        numberOfPages,
        isShared: false,
        status: StoryStatus.COMPLETED,
        prompt,
        coverUrl: HARDCODED_COVER,
        description: HARDCODED_DESCRIPTION,
        characters: characterIds && characterIds.length > 0 ? {
          create: characterIds.map(characterId => ({ characterId })),
        } : undefined,
      },
    });

    // Insérer les pages en dur (on boucle si numberOfPages > 12)
    const pagesToCreate = Array.from({ length: numberOfPages }, (_, i) => {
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
