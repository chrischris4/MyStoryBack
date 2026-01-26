import { Injectable, ForbiddenException, ConflictException, BadRequestException } from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { CreateAuthDto } from './dto/create-auth.dto';

@Injectable()
export class AuthService {
  constructor(private prisma: PrismaService, private jwt: JwtService) { }

  async register(dto: CreateAuthDto) {
    // Vérifier si l'email existe déjà
    const existingUser = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });
    if (existingUser) {
      throw new ConflictException('Cet email est déjà utilisé');
    }

    // Vérifier si le nom du profil existe déjà (si fourni)
    if (dto.name) {
      const existingProfile = await this.prisma.profil.findUnique({
        where: { name: dto.name },
      });
      if (existingProfile) {
        throw new ConflictException('Ce nom d\'utilisateur est déjà pris');
      }
    }

    const hash = await bcrypt.hash(dto.password, 10);

    const user = await this.prisma.user.create({
      data: {
        email: dto.email,
        password: hash,
        profil: {
          create: {
            name: dto.name || 'New user',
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

    if (!user) {
      throw new ForbiddenException({
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid credentials',
      });
    }

    const pwMatch = await bcrypt.compare(dto.password, user.password);
    if (!pwMatch) {
      throw new ForbiddenException({
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid credentials',
      });
    }

    if (!user.profil || user.profil.id === null) {
      throw new BadRequestException({
        code: 'MISSING_PROFILE',
        message: 'Profil manquant pour cet utilisateur',
      });
    }

    const tokens = await this.issueTokens(user.id, user.email, user.profil.id);

    // Test immédiat de vérification du refresh token
    try {
      await this.verifyRefreshToken(tokens.refreshToken);
    } catch (error) {
      console.error('❌ PROBLÈME: Le refresh token généré ne peut pas être vérifié!', error.message);
    }

    return tokens;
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

    if (!user) {
      console.error('❌ Utilisateur introuvable');
      throw new ForbiddenException('Access Denied');
    }

    if (!user.refreshToken) {
      console.error('❌ Pas de refresh token stocké en base');
      throw new ForbiddenException('Access Denied');
    }

    const tokenMatches = await bcrypt.compare(refreshToken, user.refreshToken);

    if (!tokenMatches) {
      console.error('❌ Les tokens ne correspondent pas');
      throw new ForbiddenException('Invalid refresh token');
    }

    if (user.profilId === null) {
      throw new Error('Profil manquant pour cet utilisateur');
    }

    return this.issueTokens(user.id, user.email, user.profilId);
  }

  async verifyRefreshToken(refreshToken: string) {
    try {
      const payload = await this.jwt.verifyAsync(refreshToken, {
        secret: process.env.JWT_REFRESH_SECRET,
      });
      return payload;
    } catch (error) {
      console.error('❌ Erreur lors de la vérification du refresh token:', error.message);
      console.error('❌ Nom de l\'erreur:', error.name);
      throw new ForbiddenException('Invalid or expired refresh token');
    }
  }

  async logout(userId: number) {
    await this.prisma.user.update({
      where: { id: userId },
      data: { refreshToken: null },
    });
  }

}
