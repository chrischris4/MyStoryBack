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

    const coinsPerPlan: Record<string, number> = {
      ADVENTURER: 10,
      EXPLORER: 0,
      LEGEND: 20,
    };

    for (const sub of activeSubs) {
      // Vérifier si 30 jours sont passés depuis le dernier ajout
      const lastAdded = sub.startDate; // ou tu peux créer un champ lastCoinAdded
      const daysPassed = Math.floor((today.getTime() - lastAdded.getTime()) / (1000 * 60 * 60 * 24));
      if (daysPassed >= 30) {
        const planName = sub.plan.name.toUpperCase();
        const coinsToAdd = coinsPerPlan[planName] ?? 0;
        if (coinsToAdd > 0) {
          await this.prisma.user.update({
            where: { id: sub.user.id },
            data: { storyCoin: { increment: coinsToAdd } },
          });
        }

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

      verificationResult = await this.iapVerification.verifyGooglePlaySubscription(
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

    // Extraire les dates depuis les données de vérification
    const now = new Date();
    const purchaseDate = verificationResult.data.purchaseDate
      ? new Date(parseInt(verificationResult.data.purchaseDate))
      : verificationResult.data.startTimeMillis
        ? new Date(parseInt(verificationResult.data.startTimeMillis))
        : now;

    const endDate = verificationResult.data.expiryTimeMillis
      ? new Date(parseInt(verificationResult.data.expiryTimeMillis))
      : new Date(now.getTime() + plan.duration * 24 * 60 * 60 * 1000);

    const amount = plan.price;

    const coinsPerPlan: Record<string, number> = {
      ADVENTURER: 10,
      EXPLORER: 0,
      LEGEND: 20,
    };

    // Récupérer l'abonnement actif précédent
    const previousSub = await this.prisma.subscription.findFirst({
      where: { userId, isActive: true },
      include: { plan: true },
    });

    const previousCoins = previousSub
      ? (coinsPerPlan[previousSub.plan.name.toUpperCase()] ?? 0)
      : 0;
    const newCoins = coinsPerPlan[plan.name.toUpperCase()] ?? 0;
    const coinsToCredit = Math.max(0, newCoins - previousCoins);

    // Désactiver l'ancien abonnement si existant
    if (previousSub) {
      await this.prisma.subscription.update({
        where: { id: previousSub.id },
        data: { isActive: false },
      });
    }

    const subscription = await this.prisma.subscription.create({
      data: {
        userId,
        planId: dto.planId,
        startDate: now,
        endDate,
        isActive: true,
      },
    });

    // Créditer la différence de coins si upgrade
    if (coinsToCredit > 0) {
      await this.prisma.user.update({
        where: { id: userId },
        data: { storyCoin: { increment: coinsToCredit } },
      });
      this.logger.log(`💰 ${coinsToCredit} coins crédités pour user ${userId} (changement de plan)`);
    }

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
