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
  async syncGooglePlaySubscriptions() {
    this.logger.log('🔄 Synchronisation des abonnements Google Play...');

    const activeSubs = await this.prisma.subscription.findMany({
      where: { isActive: true },
      include: {
        plan: true,
        transactions: {
          where: { platform: 'android', purchaseToken: { not: null } },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    });

    const googleAccessToken = await this.getGooglePlayAccessToken();
    const packageName = process.env.GOOGLE_PACKAGE_NAME!;

    for (const sub of activeSubs) {
      const transaction = sub.transactions[0];
      if (!transaction?.purchaseToken) continue;

      try {
        const result = await this.iapVerification.verifyGooglePlaySubscription(
          packageName,
          transaction.storeProductId,
          transaction.purchaseToken,
          googleAccessToken,
        );

        if (!result.isValid) {
          // Abonnement expiré ou révoqué
          await this.prisma.subscription.update({
            where: { id: sub.id },
            data: { isActive: false },
          });
          await this.prisma.user.update({
            where: { id: sub.userId },
            data: { subscriptionPlan: 'FREE' },
          });
          this.logger.log(`❌ Abonnement ${sub.id} désactivé (expiré sur Google Play)`);
        } else {
          // Mettre à jour la endDate avec la vraie date d'expiration Google Play
          const newEndDate = new Date(parseInt(result.data.expiryTimeMillis));
          await this.prisma.subscription.update({
            where: { id: sub.id },
            data: { endDate: newEndDate },
          });
          this.logger.log(`✅ Abonnement ${sub.id} synchronisé jusqu'au ${newEndDate.toISOString()}`);
        }
      } catch (error) {
        this.logger.error(`❌ Erreur sync abonnement ${sub.id}: ${error.message}`);
      }
    }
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

  async handleGoogleWebhook(body: any): Promise<void> {
    try {
      const messageData = body?.message?.data;
      if (!messageData) return;

      const decoded = JSON.parse(Buffer.from(messageData, 'base64').toString('utf-8'));
      const notification = decoded.subscriptionNotification;
      if (!notification) return;

      const { notificationType, purchaseToken } = notification;

      // Retrouver la transaction via le purchaseToken
      const transaction = await this.prisma.transaction.findFirst({
        where: { purchaseToken },
        include: { subscription: { include: { plan: true } } },
      });

      if (!transaction?.subscription) {
        this.logger.warn(`⚠️ Webhook Google: aucun abonnement trouvé pour purchaseToken ${purchaseToken}`);
        return;
      }

      const subscription = transaction.subscription;

      // Types: 2=RENEWED, 3=CANCELED, 12=REVOKED, 13=EXPIRED
      switch (notificationType) {
        case 2: // SUBSCRIPTION_RENEWED
          await this.prisma.subscription.update({
            where: { id: subscription.id },
            data: {
              isActive: true,
              endDate: new Date(Date.now() + subscription.plan.duration * 24 * 60 * 60 * 1000),
              startDate: new Date(),
            },
          });
          this.logger.log(`✅ Abonnement renouvelé pour subscription ${subscription.id}`);
          break;

        case 3: // SUBSCRIPTION_CANCELED (annulé mais actif jusqu'à endDate)
          this.logger.log(`ℹ️ Abonnement annulé (actif jusqu'au ${subscription.endDate}) pour subscription ${subscription.id}`);
          break;

        case 12: // SUBSCRIPTION_REVOKED
        case 13: // SUBSCRIPTION_EXPIRED
          await this.prisma.subscription.update({
            where: { id: subscription.id },
            data: { isActive: false },
          });
          await this.prisma.user.update({
            where: { id: subscription.userId },
            data: { subscriptionPlan: 'FREE' },
          });
          this.logger.log(`❌ Abonnement expiré/révoqué pour subscription ${subscription.id}`);
          break;

        default:
          this.logger.log(`ℹ️ Webhook Google type ${notificationType} ignoré`);
      }
    } catch (error) {
      this.logger.error('❌ Erreur traitement webhook Google:', error.message);
    }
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
