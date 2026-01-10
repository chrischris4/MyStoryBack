import { Injectable, BadRequestException, Logger } from '@nestjs/common';
import { Subscription, PurchaseType, PlanTypes } from '../../generated/prisma';

import { PrismaService } from '../prisma/prisma.service';
import { Cron, CronExpression } from '@nestjs/schedule';
import { IAPVerificationService } from './iap-verification.service';
import { TransactionService } from '../transaction/transaction.service';
import { VerifyPurchaseDto, Platform } from './dto/verify-purchase.dto';
// import { NotificationService } from 'src/notification/notification.service';


@Injectable()
export class SubscriptionService {
  private readonly logger = new Logger(SubscriptionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly iapVerification: IAPVerificationService,
    private readonly transactionService: TransactionService,
    // private readonly notification: NotificationService,

  ) { }

  async subscribe(userId: number, planId: number): Promise<Subscription> {
    const now = new Date();
    const plan = await this.prisma.subscribePlan.findUnique({ where: { id: planId } });

    if (!plan) throw new Error("Plan non trouvé");

    // On crée la souscription pour l'utilisateur
    return this.prisma.subscription.create({
      data: {
        userId,
        planId,
        startDate: now,
        endDate: new Date(now.getTime() + plan.duration * 24 * 60 * 60 * 1000),
        isActive: true,
      },
    });
  }
  @Cron(CronExpression.EVERY_DAY_AT_MIDNIGHT)
  async addMonthlyStoryCoins() {
    const today = new Date();

    // Récupérer toutes les subscriptions actives
    const activeSubs = await this.prisma.subscription.findMany({
      where: { isActive: true },
      include: { user: { include: { profil: true } }, plan: true },
    });

    for (const sub of activeSubs) {
      // Vérifier si 30 jours sont passés depuis le dernier ajout
      const lastAdded = sub.startDate; // ou tu peux créer un champ lastCoinAdded
      const daysPassed = Math.floor((today.getTime() - lastAdded.getTime()) / (1000 * 60 * 60 * 24));
      if (daysPassed >= 30) {
        // Ajouter 10 storyCoin
        await this.prisma.user.update({
          where: { id: sub.user.id },
          data: { storyCoin: { increment: 10 } },
        });

          // if (sub.user.fcmToken) {
          //   await this.notification.notifyUser(
          //     sub.user.id,
          //     'StoryCoin crédité 🎉',
          //     'Vous avez reçu 10 StoryCoins pour votre abonnement actif.',
          //     sub.user.fcmToken, // maintenant c'est bien un string
          //   );
          // }

        // Mettre à jour startDate ou lastCoinAdded pour la prochaine période
        await this.prisma.subscription.update({
          where: { id: sub.id },
          data: { startDate: today }, // ou lastCoinAdded = today
        });
      }
    }
  }

  async cancelSubscription(userId: number, subscriptionId: number) {
    // Vérifier que c'est bien l'utilisateur
    const subscription = await this.prisma.subscription.findUnique({
      where: { id: subscriptionId },
    });

    if (!subscription || subscription.userId !== userId) {
      throw new Error("Subscription non trouvée ou accès interdit");
    }

    // Désactiver la subscription
    return this.prisma.subscription.update({
      where: { id: subscriptionId },
      data: { isActive: false },
    });
  }

  async getUserSubscriptions(userId: number): Promise<Subscription[]> {
    return this.prisma.subscription.findMany({
      where: { userId },
      include: { plan: true },
      orderBy: { startDate: 'desc' },
    });
  }

  /**
   * Vérifie un achat In-App et crée l'abonnement si valide
   */
  async verifyAndCreateSubscription(userId: number, dto: VerifyPurchaseDto): Promise<Subscription> {
    this.logger.log(`🔍 Vérification d'achat ${dto.platform} pour user ${userId}`);

    // Récupérer le plan
    const plan = await this.prisma.subscribePlan.findUnique({ where: { id: dto.planId } });
    if (!plan) {
      throw new BadRequestException('Plan non trouvé');
    }

    let verificationResult: { isValid: boolean; data?: any; error?: string };
    let transactionId: string;
    let originalTransactionId: string | undefined;
    let purchaseToken: string | undefined;

    // Vérifier selon la plateforme
    if (dto.platform === Platform.IOS) {
      // Vérification iOS
      if (!dto.receipt) {
        throw new BadRequestException('Le reçu iOS est requis');
      }

      // TODO: Ajouter ton shared secret dans les variables d'environnement
      const sharedSecret = process.env.APPLE_SHARED_SECRET;
      verificationResult = await this.iapVerification.verifyAppleReceipt(dto.receipt, sharedSecret);

      if (!verificationResult.isValid) {
        this.logger.error(`❌ Reçu iOS invalide: ${verificationResult.error}`);
        throw new BadRequestException(`Reçu invalide: ${verificationResult.error}`);
      }

      transactionId = verificationResult.data.transactionId;
      originalTransactionId = verificationResult.data.originalTransactionId;

    } else if (dto.platform === Platform.ANDROID) {
      // Vérification Android
      if (!dto.purchaseToken || !dto.packageName) {
        throw new BadRequestException('Le purchaseToken et packageName sont requis pour Android');
      }

      // TODO: Implémenter l'authentification OAuth2 pour Google Play
      // Pour l'instant, on va supposer que tu as un accessToken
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

    // Vérifier si cet achat n'a pas déjà été enregistré (éviter les doublons)
    const existingTransaction = await this.transactionService.findByTransactionId(transactionId);

    if (existingTransaction) {
      this.logger.warn(`⚠️ Transaction ${transactionId} déjà enregistrée`);
      // Retourner l'abonnement existant associé à cette transaction
      if (existingTransaction.subscriptionId) {
        const subscription = await this.prisma.subscription.findUnique({
          where: { id: existingTransaction.subscriptionId },
        });
        if (subscription) return subscription;
      }
    }

    // Extraire le montant et la date d'achat depuis les données de vérification
    const purchaseDate = verificationResult.data.purchaseDate
      ? new Date(parseInt(verificationResult.data.purchaseDate))
      : new Date();

    const amount = plan.price; // Utiliser le prix du plan

    // Créer l'abonnement et la transaction dans une transaction Prisma
    const now = new Date();
    const subscription = await this.prisma.subscription.create({
      data: {
        userId,
        planId: dto.planId,
        startDate: now,
        endDate: new Date(now.getTime() + plan.duration * 24 * 60 * 60 * 1000),
        isActive: true,
      },
    });

    // Créer la transaction
    await this.transactionService.createTransaction({
      userId,
      purchaseType: PurchaseType.SUBSCRIPTION,
      subscriptionId: subscription.id,
      platform: dto.platform,
      transactionId,
      originalTransactionId,
      purchaseToken,
      receipt: dto.receipt,
      storeProductId: dto.productId,
      amount,
      currency: 'EUR',
      purchaseDate,
      isVerified: true,
    });

    // Mettre à jour le plan d'abonnement de l'utilisateur
    const planType = plan.name.toUpperCase() as PlanTypes;
    await this.prisma.user.update({
      where: { id: userId },
      data: { subscriptionPlan: planType },
    });

    this.logger.log(`✅ Abonnement et transaction créés avec succès pour user ${userId}`);
    return subscription;
  }

  /**
   * TODO: Implémenter l'authentification OAuth2 pour Google Play
   * Pour obtenir un accessToken Google, tu dois :
   * 1. Créer un Service Account dans Google Cloud Console
   * 2. Télécharger le fichier JSON des credentials
   * 3. Utiliser la bibliothèque google-auth-library pour générer un token
   */
  private async getGooglePlayAccessToken(): Promise<string> {
    // Pour l'instant, on retourne une chaîne vide
    // Tu devras implémenter ceci avec google-auth-library
    this.logger.warn('⚠️ Google Play Access Token non implémenté - utilise GOOGLE_PLAY_ACCESS_TOKEN dans .env');
    return '';
  }

}
