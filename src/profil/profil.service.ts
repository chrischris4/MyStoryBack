import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';

@Injectable()
export class ProfilService {
  constructor(private prisma: PrismaService) {}

  async getMe(userId: number) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { profil: true },
    });

    if (!user?.profil) throw new NotFoundException('Profil non trouvé');
    return user.profil;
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
