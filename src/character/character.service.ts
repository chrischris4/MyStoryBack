import { Injectable, NotFoundException, ForbiddenException } from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
// import { VoiceService } from 'src/voice/voice.service'; // 🔇 voix désactivées
import { CreateCharacterDto } from './dto/create-character.dto';
import { UpdateCharacterDto } from './dto/update-character.dto';

@Injectable()
export class CharacterService {
  constructor(
    private prisma: PrismaService,
    // private voiceService: VoiceService, // 🔇 voix désactivées
  ) {}

  // 🔇 voix désactivées
  // private async checkVoice(voiceId: number | null | undefined, userId: number) {
  //   if (voiceId) await this.voiceService.findUsable(voiceId, userId);
  // }

  /**
   * Créer un nouveau personnage
   */
  async create(userId: number, dto: CreateCharacterDto) {
    // await this.checkVoice(dto.voiceId, userId); // 🔇 voix désactivées
    return this.prisma.character.create({
      data: {
        ...dto,
        userId,
      },
    });
  }

  /**
   * Récupérer tous les personnages d'un utilisateur
   */
  async findAllByUser(userId: number) {
    return this.prisma.character.findMany({
      where: { userId },
      include: {
        _count: {
          select: { stories: true },
        },
        // voice: { select: { id: true, name: true, kind: true, category: true, previewUrl: true } }, // 🔇 voix désactivées
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * Récupérer un personnage par son ID
   */
  async findOne(characterId: number, userId: number) {
    const character = await this.prisma.character.findUnique({
      where: { id: characterId },
      include: {
        stories: {
          select: {
            story: {
              select: {
                id: true,
                title: true,
                coverUrl: true,
                createdAt: true,
              },
            },
          },
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    if (!character) {
      throw new NotFoundException('Personnage non trouvé');
    }

    if (character.userId !== userId) {
      throw new ForbiddenException('Vous n\'avez pas accès à ce personnage');
    }

    return character;
  }

  /**
   * Mettre à jour un personnage
   */
  async update(characterId: number, userId: number, dto: UpdateCharacterDto) {
    const character = await this.prisma.character.findUnique({
      where: { id: characterId },
    });

    if (!character) {
      throw new NotFoundException('Personnage non trouvé');
    }

    if (character.userId !== userId) {
      throw new ForbiddenException('Vous n\'avez pas accès à ce personnage');
    }

    // await this.checkVoice(dto.voiceId, userId); // 🔇 voix désactivées

    return this.prisma.character.update({
      where: { id: characterId },
      data: dto,
    });
  }

  /**
   * Supprimer un personnage
   */
  async remove(characterId: number, userId: number) {
    const character = await this.prisma.character.findUnique({
      where: { id: characterId },
      include: { _count: { select: { stories: true } } },
    });

    if (!character) {
      throw new NotFoundException('Personnage non trouvé');
    }

    if (character.userId !== userId) {
      throw new ForbiddenException('Vous n\'avez pas accès à ce personnage');
    }

    return this.prisma.character.delete({
      where: { id: characterId },
    });
  }
}
