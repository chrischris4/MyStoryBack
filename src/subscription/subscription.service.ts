import { Injectable } from '@nestjs/common';
import { Subscription } from '../../generated/prisma';

import { PrismaService } from '../prisma/prisma.service';
import { Cron, CronExpression } from '@nestjs/schedule';
// import { NotificationService } from 'src/notification/notification.service';


@Injectable()
export class SubscriptionService {
  constructor(
    private readonly prisma: PrismaService,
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
        if (sub.user.profil) {
          await this.prisma.profil.update({
            where: { id: sub.user.profil.id },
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

}
