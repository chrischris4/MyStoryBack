import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';

@Injectable()
export class ProfilService {
  constructor(private prisma: PrismaService) {}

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

  async update(userId: number, data: { name?: string; imageUrl?: string }) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });
    if (!user?.profilId) throw new NotFoundException('Profil non associé');

    return this.prisma.profil.update({
      where: { id: user.profilId },
      data,
    });
  }
}
