import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateFavoriteStoryDto } from './dto/create-favorite-story.dto';
import { Story } from 'generated/prisma';

@Injectable()
export class FavoriteStoryService {
  constructor(private prisma: PrismaService) {}

  async addFavorite(userId: number, storyId: number) {
    // ✅ Utilise upsert pour être idempotent :
    // Si le favori existe déjà, ne fait rien et retourne l'existant
    // Sinon, le crée
    return this.prisma.favoriteStory.upsert({
      where: {
        userId_storyId: {
          userId,
          storyId,
        },
      },
      update: {}, // Ne rien faire si existe déjà
      create: {
        userId,
        storyId,
      },
    });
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

  async findFavoritesByUserId(userId: number): Promise<Story[]> {
    const favorites = await this.prisma.favoriteStory.findMany({
      where: { userId },
      include: {
        story: {
          include: {
            pages: { orderBy: { pageIndex: 'asc' } },
            user: {
              include: {
                profil: true,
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

    return !!favorite; // Retourne true si existe, false sinon
  }

}

