import { Injectable, Logger } from '@nestjs/common';
import { S3Client, PutObjectCommand, ListObjectsV2Command, DeleteObjectsCommand } from '@aws-sdk/client-s3';

@Injectable()
export class R2Service {
  private readonly logger = new Logger(R2Service.name);
  private s3Client: S3Client;
  private r2BucketName: string;
  private r2PublicUrl: string;

  constructor() {
    const r2AccountId = process.env.R2_ACCOUNT_ID;
    const r2AccessKeyId = process.env.R2_ACCESS_KEY_ID;
    const r2SecretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
    this.r2BucketName = process.env.R2_BUCKET_NAME || 'mystory-images';
    this.r2PublicUrl = process.env.R2_PUBLIC_URL || '';

    if (!r2AccountId || !r2AccessKeyId || !r2SecretAccessKey) {
      throw new Error('❌ Configuration R2 manquante dans .env (R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY)');
    }

    this.s3Client = new S3Client({
      region: 'auto',
      endpoint: `https://${r2AccountId}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: r2AccessKeyId,
        secretAccessKey: r2SecretAccessKey,
      },
    });
  }

  async upload(key: string, body: Buffer, contentType: string): Promise<string> {
    await this.s3Client.send(
      new PutObjectCommand({
        Bucket: this.r2BucketName,
        Key: key,
        Body: body,
        ContentType: contentType,
      }),
    );

    return `${this.r2PublicUrl}/${key}`;
  }

  async deleteKeys(keys: string[]): Promise<void> {
    for (let i = 0; i < keys.length; i += 1000) {
      const batch = keys.slice(i, i + 1000).map((Key) => ({ Key }));
      try {
        await this.s3Client.send(
          new DeleteObjectsCommand({ Bucket: this.r2BucketName, Delete: { Objects: batch, Quiet: true } }),
        );
      } catch (error) {
        this.logger.error(`❌ Suppression R2 échouée: ${error.message}`);
      }
    }
  }

  // Supprime tous les fichiers d'un dossier (ex: story_12/). Ne lève jamais d'erreur.
  async deletePrefix(prefix: string): Promise<void> {
    try {
      let continuationToken: string | undefined;
      do {
        const list = await this.s3Client.send(
          new ListObjectsV2Command({ Bucket: this.r2BucketName, Prefix: prefix, ContinuationToken: continuationToken }),
        );
        const objects = (list.Contents ?? []).filter((o) => o.Key).map((o) => ({ Key: o.Key as string }));
        if (objects.length > 0) {
          await this.s3Client.send(
            new DeleteObjectsCommand({ Bucket: this.r2BucketName, Delete: { Objects: objects, Quiet: true } }),
          );
        }
        continuationToken = list.IsTruncated ? list.NextContinuationToken : undefined;
      } while (continuationToken);
    } catch (error) {
      this.logger.error(`❌ Suppression R2 "${prefix}" échouée: ${error.message}`);
    }
  }
}
