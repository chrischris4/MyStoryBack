import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateFavoriteStoryDto } from './dto/create-favorite-story.dto';
import { Story } from 'generated/prisma';

@Injectable()
export class FavoriteStoryService {
  constructor(private prisma: PrismaService) {}

  async addFavorite(userId: number, storyId: number) {
    return this.prisma.favoriteStory.create({
      data: {
        userId,
        storyId,
      },
    });
  }

  async removeFavorite(userId: number, storyId: number) {
    try {
      return await this.prisma.favoriteStory.delete({
        where: {
          userId_storyId: {
            userId,
            storyId,
          },
        },
      });
    } catch {
      throw new NotFoundException('Favori non trouvé.');
    }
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

}

