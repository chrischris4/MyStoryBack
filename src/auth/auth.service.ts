import { Injectable, ForbiddenException, ConflictException, BadRequestException, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { CreateAuthDto } from './dto/create-auth.dto';
import { OAuthLoginDto, OAuthProvider } from './dto/oauth.dto';
import { ForgotPasswordDto, VerifyResetCodeDto, ResetPasswordDto } from './dto/forgot-password.dto';
import { EmailService } from 'src/email/email.service';
import axios from 'axios';

@Injectable()
export class AuthService {
  constructor(
    private prisma: PrismaService,
    private jwt: JwtService,
    private emailService: EmailService,
  ) { }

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

    // Utilisateur OAuth sans mot de passe
    if (!user.password) {
      throw new ForbiddenException({
        code: 'OAUTH_USER',
        message: 'Ce compte utilise une connexion Google ou Facebook. Veuillez vous connecter via OAuth.',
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

  /**
   * OAuth Login - Google ou Facebook
   * Vérifie le token et crée/connecte l'utilisateur
   */
  async oauthLogin(dto: OAuthLoginDto) {
    let oauthUser: { id: string; email: string; name?: string };

    if (dto.provider === OAuthProvider.GOOGLE) {
      oauthUser = await this.verifyGoogleToken(dto.accessToken);
    } else if (dto.provider === OAuthProvider.FACEBOOK) {
      oauthUser = await this.verifyFacebookToken(dto.accessToken);
    } else {
      throw new BadRequestException('Provider OAuth non supporté');
    }

    // Chercher l'utilisateur par OAuth ID ou email
    let user = await this.findOrCreateOAuthUser(
      dto.provider,
      oauthUser.id,
      oauthUser.email,
      dto.name || oauthUser.name || 'Utilisateur',
    );

    if (!user.profil || user.profil.id === null) {
      throw new BadRequestException({
        code: 'MISSING_PROFILE',
        message: 'Profil manquant pour cet utilisateur',
      });
    }

    return this.issueTokens(user.id, user.email, user.profil.id);
  }

  /**
   * Vérifie un token Google et retourne les infos utilisateur
   */
  private async verifyGoogleToken(accessToken: string): Promise<{ id: string; email: string; name?: string }> {
    try {
      // Utiliser l'API Google pour récupérer les infos utilisateur
      const response = await axios.get(
        `https://www.googleapis.com/oauth2/v3/userinfo`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
        },
      );

      const { sub, email, name } = response.data;

      if (!email) {
        throw new UnauthorizedException('Email non disponible dans le token Google');
      }

      return { id: sub, email, name };
    } catch (error) {
      console.error('❌ Erreur vérification Google:', error.message);
      throw new UnauthorizedException('Token Google invalide');
    }
  }

  /**
   * Vérifie un token Facebook et retourne les infos utilisateur
   */
  private async verifyFacebookToken(accessToken: string): Promise<{ id: string; email: string; name?: string }> {
    try {
      // Récupérer les infos utilisateur via l'API Facebook
      const response = await axios.get(
        `https://graph.facebook.com/me?fields=id,email,name&access_token=${accessToken}`,
      );

      const { id, email, name } = response.data;

      if (!email) {
        throw new UnauthorizedException('Email non disponible. Assurez-vous d\'autoriser l\'accès à l\'email.');
      }

      return { id, email, name };
    } catch (error) {
      console.error('❌ Erreur vérification Facebook:', error.message);
      throw new UnauthorizedException('Token Facebook invalide');
    }
  }

  /**
   * Trouve ou crée un utilisateur OAuth
   */
  private async findOrCreateOAuthUser(
    provider: OAuthProvider,
    oauthId: string,
    email: string,
    name: string,
  ) {
    // 1. Chercher par OAuth ID
    const oauthField = provider === OAuthProvider.GOOGLE ? 'googleId' : 'facebookId';

    let user = await this.prisma.user.findFirst({
      where: { [oauthField]: oauthId },
      include: { profil: true },
    });

    if (user) {
      return user;
    }

    // 2. Chercher par email (utilisateur existant qui se connecte avec OAuth pour la première fois)
    user = await this.prisma.user.findUnique({
      where: { email },
      include: { profil: true },
    });

    if (user) {
      // Lier le compte OAuth à l'utilisateur existant
      user = await this.prisma.user.update({
        where: { id: user.id },
        data: { [oauthField]: oauthId },
        include: { profil: true },
      });
      return user;
    }

    // 3. Créer un nouvel utilisateur
    // Générer un nom unique pour le profil
    let profileName = name;
    let counter = 1;
    while (await this.prisma.profil.findUnique({ where: { name: profileName } })) {
      profileName = `${name}${counter}`;
      counter++;
    }

    user = await this.prisma.user.create({
      data: {
        email,
        [oauthField]: oauthId,
        profil: {
          create: {
            name: profileName,
            imageUrl: null,
          },
        },
      },
      include: { profil: true },
    });

    return user;
  }

  // ==========================================
  // FORGOT PASSWORD
  // ==========================================

  /**
   * Génère et envoie un code de réinitialisation par email
   */
  async forgotPassword(dto: ForgotPasswordDto) {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
      include: { profil: true },
    });

    // On ne révèle pas si l'email existe ou non (sécurité)
    if (!user) {
      return { message: 'Si cet email existe, un code de réinitialisation a été envoyé.' };
    }

    // Vérifier que l'utilisateur n'est pas un utilisateur OAuth sans mot de passe
    if (!user.password && (user.googleId || user.facebookId)) {
      throw new BadRequestException({
        code: 'OAUTH_USER',
        message: 'Ce compte utilise une connexion Google ou Facebook. Veuillez vous connecter via votre provider.',
      });
    }

    // Générer un code à 6 chiffres
    const code = Math.floor(100000 + Math.random() * 900000).toString();

    // Expiration dans 15 minutes
    const expiry = new Date(Date.now() + 15 * 60 * 1000);

    // Sauvegarder le code hashé en BDD
    const hashedCode = await bcrypt.hash(code, 10);
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        resetCode: hashedCode,
        resetCodeExpiry: expiry,
      },
    });

    // Envoyer l'email
    const emailSent = await this.emailService.sendPasswordResetEmail(
      user.email,
      code,
      user.profil?.name,
    );

    if (!emailSent) {
      throw new BadRequestException('Erreur lors de l\'envoi de l\'email. Veuillez réessayer.');
    }

    return { message: 'Si cet email existe, un code de réinitialisation a été envoyé.' };
  }

  /**
   * Vérifie si un code de réinitialisation est valide
   */
  async verifyResetCode(dto: VerifyResetCodeDto) {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });

    if (!user || !user.resetCode || !user.resetCodeExpiry) {
      throw new BadRequestException({
        code: 'INVALID_CODE',
        message: 'Code invalide ou expiré',
      });
    }

    // Vérifier l'expiration
    if (new Date() > user.resetCodeExpiry) {
      // Nettoyer le code expiré
      await this.prisma.user.update({
        where: { id: user.id },
        data: { resetCode: null, resetCodeExpiry: null },
      });
      throw new BadRequestException({
        code: 'CODE_EXPIRED',
        message: 'Le code a expiré. Veuillez en demander un nouveau.',
      });
    }

    // Vérifier le code
    const codeMatches = await bcrypt.compare(dto.code, user.resetCode);
    if (!codeMatches) {
      throw new BadRequestException({
        code: 'INVALID_CODE',
        message: 'Code invalide',
      });
    }

    return { valid: true, message: 'Code valide' };
  }

  /**
   * Réinitialise le mot de passe avec un code valide
   */
  async resetPassword(dto: ResetPasswordDto) {
    // D'abord vérifier le code
    await this.verifyResetCode({ email: dto.email, code: dto.code });

    // Hasher le nouveau mot de passe
    const hashedPassword = await bcrypt.hash(dto.newPassword, 10);

    // Mettre à jour le mot de passe et supprimer le code
    const user = await this.prisma.user.update({
      where: { email: dto.email },
      data: {
        password: hashedPassword,
        resetCode: null,
        resetCodeExpiry: null,
        refreshToken: null, // Déconnecter toutes les sessions
      },
      include: { profil: true },
    });

    // Optionnel : reconnecter l'utilisateur automatiquement
    if (user.profil) {
      return {
        message: 'Mot de passe réinitialisé avec succès',
        ...(await this.issueTokens(user.id, user.email, user.profil.id)),
      };
    }

    return { message: 'Mot de passe réinitialisé avec succès' };
  }

}
