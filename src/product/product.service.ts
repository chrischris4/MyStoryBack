import { Injectable, BadRequestException, Logger } from '@nestjs/common';
import { Product, PurchaseType } from '../../generated/prisma';
import { PrismaService } from '../prisma/prisma.service';
import { IAPVerificationService } from '../subscription/iap-verification.service';
import { TransactionService } from '../transaction/transaction.service';
import { VerifyPurchaseDto, Platform } from '../subscription/dto/verify-purchase.dto';

@Injectable()
export class ProductService {
  private readonly logger = new Logger(ProductService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly iapVerification: IAPVerificationService,
    private readonly transactionService: TransactionService,
  ) {}

  /**
   * Récupère tous les produits actifs (packs de coins)
   */
  async getAllProducts(): Promise<Product[]> {
    return this.prisma.product.findMany({
      where: { isActive: true },
      orderBy: { price: 'asc' },
    });
  }

  /**
   * Récupère un produit par son ID
   */
  async getProductById(id: number): Promise<Product | null> {
    return this.prisma.product.findUnique({
      where: { id },
    });
  }

  /**
   * Trouve un produit par son productId Apple ou Google
   */
  async findProductByStoreId(storeProductId: string, platform: string): Promise<Product | null> {
    if (platform === 'ios') {
      return this.prisma.product.findFirst({
        where: { appleProductId: storeProductId, isActive: true },
      });
    } else {
      return this.prisma.product.findFirst({
        where: { googleProductId: storeProductId, isActive: true },
      });
    }
  }

  /**
   * Vérifie un achat de produit et crédite les coins
   */
  async verifyAndPurchaseProduct(userId: number, dto: VerifyPurchaseDto): Promise<{ success: boolean; coinsAdded: number }> {
    this.logger.log(`🛍️ Vérification d'achat de produit ${dto.platform} pour user ${userId}`);

    // Trouver le produit par son storeProductId
    const product = await this.findProductByStoreId(dto.productId, dto.platform);
    if (!product) {
      throw new BadRequestException(`Produit non trouvé: ${dto.productId}`);
    }

    let verificationResult: { isValid: boolean; data?: any; error?: string };
    let transactionId: string;
    let originalTransactionId: string | undefined;
    let purchaseToken: string | undefined;

    // Vérifier selon la plateforme
    if (dto.platform === Platform.IOS) {
      if (!dto.receipt) {
        throw new BadRequestException('Le reçu iOS est requis');
      }

      const sharedSecret = process.env.APPLE_SHARED_SECRET;
      verificationResult = await this.iapVerification.verifyAppleReceipt(dto.receipt, sharedSecret);

      if (!verificationResult.isValid) {
        this.logger.error(`❌ Reçu iOS invalide: ${verificationResult.error}`);
        throw new BadRequestException(`Reçu invalide: ${verificationResult.error}`);
      }

      transactionId = verificationResult.data.transactionId;
      originalTransactionId = verificationResult.data.originalTransactionId;

    } else if (dto.platform === Platform.ANDROID) {
      if (!dto.purchaseToken || !dto.packageName) {
        throw new BadRequestException('Le purchaseToken et packageName sont requis pour Android');
      }

      const googleAccessToken = process.env.GOOGLE_PLAY_ACCESS_TOKEN || await this.getGooglePlayAccessToken();

      verificationResult = await this.iapVerification.verifyGooglePlayPurchase(
        dto.packageName,
        dto.productId,
        dto.purchaseToken,
        googleAccessToken,
      );

      if (!verificationResult.isValid) {
        this.logger.error(`❌ Achat Android invalide: ${verificationResult.error}`);
        throw new BadRequestException(`Achat invalide: ${verificationResult.error}`);
      }

      transactionId = verificationResult.data.orderId;
      purchaseToken = dto.purchaseToken;

    } else {
      throw new BadRequestException('Plateforme non supportée');
    }

    // Vérifier si cet achat n'a pas déjà été enregistré
    const existingTransaction = await this.transactionService.findByTransactionId(transactionId);
    if (existingTransaction) {
      this.logger.warn(`⚠️ Transaction ${transactionId} déjà enregistrée`);
      throw new BadRequestException('Cet achat a déjà été traité');
    }

    // Extraire la date d'achat
    const purchaseDate = verificationResult.data.purchaseDate
      ? new Date(parseInt(verificationResult.data.purchaseDate))
      : new Date();

    // Créer la transaction
    await this.transactionService.createTransaction({
      userId,
      purchaseType: PurchaseType.PRODUCT,
      productIdRef: product.id,
      platform: dto.platform,
      transactionId,
      originalTransactionId,
      purchaseToken,
      receipt: dto.receipt,
      storeProductId: dto.productId,
      amount: product.price,
      currency: 'EUR',
      purchaseDate,
      isVerified: true,
    });

    // Créditer les coins à l'utilisateur
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        storyCoin: {
          increment: product.storyCoins,
        },
      },
    });

    this.logger.log(`✅ ${product.storyCoins} coins ajoutés pour user ${userId}`);

    return {
      success: true,
      coinsAdded: product.storyCoins,
    };
  }

  private async getGooglePlayAccessToken(): Promise<string> {
    const { google } = require('googleapis');
    const key = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_KEY!);

    const auth = new google.auth.GoogleAuth({
      credentials: key,
      scopes: ['https://www.googleapis.com/auth/androidpublisher'],
    });

    const client = await auth.getClient();
    const tokenResponse = await client.getAccessToken();
    return tokenResponse.token;
  }
}
