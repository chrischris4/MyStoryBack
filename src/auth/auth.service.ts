import { Injectable, ForbiddenException } from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { CreateAuthDto } from './dto/create-auth.dto';

@Injectable()
export class AuthService {
  constructor(private prisma: PrismaService, private jwt: JwtService) { }

  async register(dto: CreateAuthDto) {
    const hash = await bcrypt.hash(dto.password, 10);

    const user = await this.prisma.user.create({
      data: {
        email: dto.email,
        password: hash,
        profil: {
          create: {
            name: 'New user',
            imageUrl: null,
          },
        },
      },
      include: {
        profil: true,
      },
    });
    if (!user.profil || user.profil.id === null) {
      throw new Error('Profil manquant pour cet utilisateur');
    }

    return this.issueTokens(user.id, user.email, user.profil.id);

  }


  async login(dto: CreateAuthDto) {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
      include: { profil: true },
    });
    if (!user) throw new ForbiddenException('Invalid credentials');

    const pwMatch = await bcrypt.compare(dto.password, user.password);
    if (!pwMatch) throw new ForbiddenException('Invalid credentials');
    if (!user.profil || user.profil.id === null) {
      throw new Error('Profil manquant pour cet utilisateur');
    }

    return this.issueTokens(user.id, user.email, user.profil.id);

  }

  async issueTokens(userId: number, email: string, profilId: number) {
    const payload = { sub: userId, email, profilId };
    const [accessToken, refreshToken] = await Promise.all([
      this.jwt.signAsync(payload, {
        secret: process.env.JWT_ACCESS_SECRET,
        expiresIn: '15m',
      }),
      this.jwt.signAsync(payload, {
        secret: process.env.JWT_REFRESH_SECRET,
        expiresIn: '7d',
      }),
    ]);

    const hashedRT = await bcrypt.hash(refreshToken, 10);
    await this.prisma.user.update({
      where: { id: userId },
      data: { refreshToken: hashedRT },
    });

    return { accessToken, refreshToken };
  }


  async refreshTokens(userId: number, refreshToken: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !user.refreshToken) throw new ForbiddenException('Access Denied');

    const tokenMatches = await bcrypt.compare(refreshToken, user.refreshToken);
    if (!tokenMatches) throw new ForbiddenException('Invalid refresh token');

    if (user.profilId === null) {
      throw new Error('Profil manquant pour cet utilisateur');
    }

    return this.issueTokens(user.id, user.email, user.profilId);
  }

  async logout(userId: number) {
    await this.prisma.user.update({
      where: { id: userId },
      data: { refreshToken: null },
    });
  }

}
