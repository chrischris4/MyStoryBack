import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { Story, StoryStyles, AgeGroup } from '../../generated/prisma';
import { ReplicateService } from 'src/replicate/replicate.service';
import { ChallengeService } from 'src/challenge/challenge.service';

@Injectable()
export class StoryService {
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
    ageGroup: AgeGroup = AgeGroup.PRESCHOOL, // ✅ Tranche d'âge cible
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
    let providedCharacters: { name: string; description: string }[] = [];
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

      // ✅ Construire les objets personnages avec nom et description
      providedCharacters = characters.map(character => ({
        name: character.name,
        description: this.buildCharacterDescription(character),
      }));
    }

    // ✅ Première story = partagée par défaut
    const isFirstStory = user._count.stories === 0;

    // 🆔 Créer l'histoire AVANT de générer les images pour avoir un ID unique
    const story = await this.prisma.story.create({
      data: {
        title,
        userId,
        style,
        ageGroup,
        language,
        numberOfPages,
        isShared: isFirstStory,
        // ✅ Créer les relations avec les personnages
        characters: characterIds && characterIds.length > 0 ? {
          create: characterIds.map(characterId => ({ characterId })),
        } : undefined,
      },
    });

    try {
      // Génère l'histoire avec Replicate (passe les personnages si fournis)
      const result = await this.replicateService.generateStory(
        prompt,
        numberOfPages,
        story.id,
        style,
        title,
        language,
        providedCharacters.length > 0 ? providedCharacters : undefined,
        ageGroup, // ✅ Passer la tranche d'âge au service
      );

      // ✅ Mettre à jour la couverture et la description (teaser)
      await this.prisma.story.update({
        where: { id: story.id },
        data: {
          coverUrl: result.coverUrl,
          description: result.description, // Teaser généré par l'IA
        },
      });

      // Sauvegarde les pages en BDD (avec validation stricte)
      const validPagesToSave = result.pages.filter((page) => {
        // Validation stricte pour éviter les erreurs Prisma
        if (!page || typeof page !== 'object') {
          console.warn('⚠️ Page invalide détectée (non objet):', page);
          return false;
        }
        if (!page.page || typeof page.page !== 'number') {
          console.warn('⚠️ Page avec pageIndex invalide:', page);
          return false;
        }
        if (!page.text || typeof page.text !== 'string') {
          console.warn('⚠️ Page avec text invalide:', page);
          return false;
        }
        if (!page.imageUrl || typeof page.imageUrl !== 'string') {
          console.warn('⚠️ Page avec imageUrl invalide:', page);
          return false;
        }
        return true;
      });

      if (validPagesToSave.length === 0) {
        throw new Error('Aucune page valide générée. Impossible de créer l\'histoire.');
      }

      console.log(`✅ Pages valides à sauvegarder: ${validPagesToSave.length}/${result.pages.length}`);

      await this.prisma.page.createMany({
        data: validPagesToSave.map((page) => ({
          storyId: story.id,
          imageUrl: page.imageUrl || '', // Fallback sur chaîne vide si undefined
          pageIndex: page.page,
          text: page.text,
        })),
      });

      // 💰 Décrémenter 1 storyCoin après la génération réussie
      await this.prisma.user.update({
        where: { id: userId },
        data: { storyCoin: { decrement: 1 } },
      });

      // ✅ Vérifier les challenges si c'est la première story (auto-partagée)
      let challengeResult: { unlockedChallenges: any[]; totalReward: number } | null = null;
      if (isFirstStory) {
        challengeResult = await this.challengeService.checkAndUnlockChallenges(userId);
      }

      // Retourne la story complète avec les pages
      const completeStory = await this.prisma.story.findUnique({
        where: { id: story.id },
        include: { pages: { orderBy: { pageIndex: 'asc' } } },
      });

      return {
        story: completeStory,
        challengesUnlocked: challengeResult?.unlockedChallenges || [],
        coinsEarned: challengeResult?.totalReward || 0,
      };
    } catch (error) {
      // ❌ En cas d'erreur, supprimer l'histoire créée (rollback manuel)
      console.error('❌ Erreur lors de la génération:', error);
      await this.prisma.story.delete({ where: { id: story.id } }).catch(() => { });
      throw error;
    }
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
        favoriteBy: true,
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
      },
    });

    if (!story) {
      throw new NotFoundException(`Story avec l'ID ${storyId} introuvable`);
    }

    // Vérifier que l'utilisateur est le propriétaire
    if (story.userId !== userId) {
      throw new ForbiddenException('Vous n\'avez pas accès à cette histoire');
    }

    return story;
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
            favoriteBy: true, // ✅ favoriteCount
          },
        },
        favoriteBy: true, // ✅ Inclure les favoris pour vérifier si l'utilisateur a favorisé cette histoire
        pages: { orderBy: { pageIndex: 'asc' } },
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
      where: { isShared: true },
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
   * Construit une description détaillée du personnage pour l'IA
   */
  private buildCharacterDescription(character: any): string {
    const parts: string[] = [];

    // Nom
    parts.push(`${character.name}`);

    // Type et informations de base
    if (character.type === 'HUMAN') {
      parts.push('is a human character');

      if (character.age) {
        parts.push(`${character.age} years old`);
      }

      if (character.gender) {
        parts.push(`${character.gender}`);
      }

      // Apparence physique
      const appearance: string[] = [];
      if (character.skinColor) appearance.push(`${character.skinColor} skin`);
      if (character.hairColor) appearance.push(`${character.hairColor} hair`);
      if (character.eyeColor) appearance.push(`${character.eyeColor} eyes`);

      if (appearance.length > 0) {
        parts.push(`with ${appearance.join(', ')}`);
      }

      // Vêtements
      if (character.clothing) {
        parts.push(`wearing ${character.clothing}`);
      }
    } else if (character.type === 'ANIMAL') {
      // Type d'animal
      if (character.animalType) {
        parts.push(`is a ${character.animalType}`);
      } else {
        parts.push('is an animal character');
      }

      if (character.animalAge) {
        parts.push(`${character.animalAge}`);
      }

      if (character.gender) {
        parts.push(`${character.gender}`);
      }

      // Couleur du pelage
      if (character.furColor) {
        parts.push(`with ${character.furColor} fur`);
      }
    }

    // Ajouter la description personnalisée si elle existe
    if (character.description) {
      parts.push(`. ${character.description}`);
    }

    return parts.join(' ');
  }
}





