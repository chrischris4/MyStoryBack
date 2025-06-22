import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateFavoriteStoryDto } from './dto/create-favorite-story.dto';
import { Story } from 'generated/prisma';

@Injectable()
export class FavoriteStoryService {
  constructor(private prisma: PrismaService) {}

  async addFavorite(dto: CreateFavoriteStoryDto) {
    return this.prisma.favoriteStory.create({
      data: {
        profilId: dto.profilId,
        storyId: dto.storyId,
      },
    });
  }

  async removeFavorite(dto: CreateFavoriteStoryDto) {
    try {
      return await this.prisma.favoriteStory.delete({
        where: {
          profilId_storyId: {
            profilId: dto.profilId,
            storyId: dto.storyId,
          },
        },
      });
    } catch {
      throw new NotFoundException('Favori non trouvé.');
    }
  }

  async findFavoritesByUserId(userId: number): Promise<Story[]> {
  const user = await this.prisma.user.findUnique({
    where: { id: userId },
    include: { profil: true },
  });

  if (!user || !user.profil) {
    throw new Error('Profil introuvable pour cet utilisateur');
  }

  const favorites = await this.prisma.favoriteStory.findMany({
    where: { profilId: user.profil.id },
    include: {
      story: {
        include: {
          pages: true, // si tu veux les pages aussi
          profil: true // si besoin d'autres infos liées
        }
      }
    }
  });

  // On retourne juste les objets Story
  return favorites.map((fav) => fav.story);
}

}

