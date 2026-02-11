import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { R2Service } from '../r2/r2.service';
import sharp from 'sharp';

@Injectable()
export class ProfilService {
  constructor(
    private prisma: PrismaService,
    private readonly r2Service: R2Service,
  ) {}

  async getMe(userId: number) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        profil: true,
        subscriptions: true,
      },
    });

    if (!user) throw new NotFoundException('Utilisateur non trouvé');

    return {
      id: user.id,
      email: user.email,
      subscriptionPlan: user.subscriptionPlan,
      storyCoin: user.storyCoin,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
      profil: user.profil,
      subscriptions: user.subscriptions,
    };
  }

  async update(userId: number, data: { name?: string }, file?: Express.Multer.File) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { profil: true },
    });
    if (!user?.profilId) throw new NotFoundException('Profil non associé');

    const updateData: { name?: string; hasChangedName?: boolean; imageUrl?: string } = {};

    if (data.name) {
      // Vérifier si le pseudo a déjà été changé
      if (user.profil?.hasChangedName) {
        throw new BadRequestException('Tu ne peux changer ton pseudo qu\'une seule fois');
      }
      updateData.name = data.name;
      updateData.hasChangedName = true;
    }

    if (file) {
      updateData.imageUrl = await this.uploadProfileImage(userId, file);
    }

    return this.prisma.profil.update({
      where: { id: user.profilId },
      data: updateData,
    });
  }

  private async uploadProfileImage(userId: number, file: Express.Multer.File): Promise<string> {
    const key = `profiles/${userId}.webp`;
    const webpBuffer = await sharp(file.buffer).webp({ quality: 85 }).toBuffer();

    return this.r2Service.upload(key, webpBuffer, 'image/webp');
  }
}
