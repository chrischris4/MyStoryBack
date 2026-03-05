import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateFavoriteStoryDto } from './dto/create-favorite-story.dto';
import { NotificationService } from '../notification/notification.service';

@Injectable()
export class FavoriteStoryService {
  constructor(
    private prisma: PrismaService,
    private notificationService: NotificationService,
  ) { }

  async addFavorite(userId: number, storyId: number) {
    // Vérifier si le favori existe déjà
    const existing = await this.prisma.favoriteStory.findUnique({
      where: { userId_storyId: { userId, storyId } },
    });

    // Si déjà en favori, retourner sans notifier
    if (existing) {
      return existing;
    }

    // Créer le favori
    const favorite = await this.prisma.favoriteStory.create({
      data: { userId, storyId },
    });

    // Récupérer les infos pour la notification
    const story = await this.prisma.story.findUnique({
      where: { id: storyId },
      select: { userId: true, title: true },
    });

    // Notifier l'auteur (seulement si ce n'est pas lui-même)
    if (story && story.userId !== userId) {
      const liker = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { profil: { select: { name: true } } },
      });
      const userName = liker?.profil?.name || 'Quelqu\'un';
      await this.notificationService.notifyStoryFavorited(
        story.userId,
        userName,
        story.title,
        storyId,
      );
    }

    return favorite;
  }

  async removeFavorite(userId: number, storyId: number) {
    // ✅ Opération idempotente : supprime si existe, ne fait rien sinon
    // Utilise deleteMany qui ne lance pas d'erreur si l'élément n'existe pas
    const result = await this.prisma.favoriteStory.deleteMany({
      where: {
        userId,
        storyId,
      },
    });

    // Retourne le nombre d'éléments supprimés (0 ou 1)
    return { deleted: result.count };
  }

  async findFavoritesByUserId(userId: number) {
    const favorites = await this.prisma.favoriteStory.findMany({
      where: { userId },
      select: {
        story: {
          select: {
            id: true,
            title: true,
            description: true,
            coverUrl: true,
            isShared: true,
            language: true,
            createdAt: true,
            ageGroup: true,
            style: true,
            numberOfPages: true,
            characters: {
              select: {
                character: {
                  select: {
                    id: true,
                    name: true,
                    imageUrl: true,
                    skinColor: true,
                    hairColor: true,
                    eyeColor: true,
                    gender: true,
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
        },
      },
    });

    // On retourne juste les objets Story
    return favorites.map((fav) => fav.story);
  }

  /**
   * Vérifie si une histoire est dans les favoris d'un utilisateur
   */
  async isFavorite(userId: number, storyId: number): Promise<boolean> {
    const favorite = await this.prisma.favoriteStory.findUnique({
      where: {
        userId_storyId: {
          userId,
          storyId,
        },
      },
    });

    return !!favorite;
  }

}

