import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import sharp from 'sharp';

@Injectable()
export class ProfilService {
  private s3Client: S3Client;
  private r2BucketName: string;
  private r2PublicUrl: string;

  constructor(private prisma: PrismaService) {
    const r2AccountId = process.env.R2_ACCOUNT_ID;
    const r2AccessKeyId = process.env.R2_ACCESS_KEY_ID;
    const r2SecretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
    this.r2BucketName = process.env.R2_BUCKET_NAME || 'mystory-images';
    this.r2PublicUrl = process.env.R2_PUBLIC_URL || '';

    if (r2AccountId && r2AccessKeyId && r2SecretAccessKey) {
      this.s3Client = new S3Client({
        region: 'auto',
        endpoint: `https://${r2AccountId}.r2.cloudflarestorage.com`,
        credentials: {
          accessKeyId: r2AccessKeyId,
          secretAccessKey: r2SecretAccessKey,
        },
      });
    }
  }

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

    await this.s3Client.send(
      new PutObjectCommand({
        Bucket: this.r2BucketName,
        Key: key,
        Body: webpBuffer,
        ContentType: 'image/webp',
      }),
    );

    return `${this.r2PublicUrl}/${key}`;
  }
}
