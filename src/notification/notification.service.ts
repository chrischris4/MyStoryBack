import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';

export enum NotificationType {
  INVITATION_RECEIVED = 'INVITATION_RECEIVED',
  INVITATION_ACCEPTED = 'INVITATION_ACCEPTED',
  INVITATION_DECLINED = 'INVITATION_DECLINED',
  NEW_GROUP_STORY = 'NEW_GROUP_STORY',
  STORY_FAVORITED = 'STORY_FAVORITED',
  STORY_READY = 'STORY_READY',
  STORY_FAILED = 'STORY_FAILED',
  COINS_CREDITED = 'COINS_CREDITED',
}

type Lang = 'fr' | 'en';
type Params = Record<string, string | number>;

const MESSAGES: Record<NotificationType, Record<Lang, { title: string; body: string }>> = {
  INVITATION_RECEIVED: {
    fr: { title: 'Nouvelle invitation 💌', body: '{name} vous invite à rejoindre "{group}"' },
    en: { title: 'New invitation 💌', body: '{name} invited you to join "{group}"' },
  },
  INVITATION_ACCEPTED: {
    fr: { title: 'Invitation acceptée 🎉', body: '{name} a rejoint "{group}"' },
    en: { title: 'Invitation accepted 🎉', body: '{name} joined "{group}"' },
  },
  INVITATION_DECLINED: {
    fr: { title: 'Invitation déclinée', body: '{name} a décliné votre invitation pour "{group}"' },
    en: { title: 'Invitation declined', body: '{name} declined your invitation to "{group}"' },
  },
  NEW_GROUP_STORY: {
    fr: { title: 'Nouvelle histoire 📚', body: '{name} a ajouté une histoire dans "{group}"' },
    en: { title: 'New story 📚', body: '{name} added a story to "{group}"' },
  },
  STORY_FAVORITED: {
    fr: { title: 'Histoire ajoutée en favoris ❤️', body: '{name} a ajouté "{story}" à ses favoris' },
    en: { title: 'Story favorited ❤️', body: '{name} added "{story}" to their favorites' },
  },
  STORY_READY: {
    fr: { title: 'Ton histoire est prête ✨', body: '"{story}" t\'attend, bonne lecture !' },
    en: { title: 'Your story is ready ✨', body: '"{story}" is waiting for you, enjoy!' },
  },
  STORY_FAILED: {
    fr: { title: 'Oups, la génération a échoué', body: '"{story}" n\'a pas pu être créée. Ton StoryCoin a été remboursé.' },
    en: { title: 'Oops, generation failed', body: '"{story}" could not be created. Your StoryCoin has been refunded.' },
  },
  COINS_CREDITED: {
    fr: { title: 'StoryCoins crédités 🎉', body: 'Tu as reçu {count} StoryCoins grâce à ton abonnement.' },
    en: { title: 'StoryCoins credited 🎉', body: 'You received {count} StoryCoins with your subscription.' },
  },
};

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const EXPO_CHUNK_SIZE = 100;

@Injectable()
export class NotificationService {
  private readonly logger = new Logger(NotificationService.name);

  constructor(private prisma: PrismaService) {}

  // ======================================================
  // ⚙️ Token & préférences
  // ======================================================

  async registerPushToken(userId: number, pushToken: string, language?: string) {
    // Un token ne doit appartenir qu'à un seul compte (changement de compte sur le même téléphone)
    await this.prisma.user.updateMany({
      where: { pushToken, id: { not: userId } },
      data: { pushToken: null },
    });

    await this.prisma.user.update({
      where: { id: userId },
      data: { pushToken, ...(language ? { language: this.normalizeLang(language) } : {}) },
    });
    return { success: true };
  }

  async unregisterPushToken(userId: number) {
    await this.prisma.user.update({
      where: { id: userId },
      data: { pushToken: null },
    });
    return { success: true };
  }

  async getSettings(userId: number) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { notificationsEnabled: true },
    });
    return { enabled: user?.notificationsEnabled ?? true };
  }

  async updateSettings(userId: number, enabled: boolean) {
    await this.prisma.user.update({
      where: { id: userId },
      data: { notificationsEnabled: enabled },
    });
    return { enabled };
  }

  // ======================================================
  // 📤 Envoi push (Expo)
  // ======================================================

  private normalizeLang(language?: string | null): Lang {
    return language?.toLowerCase().startsWith('en') ? 'en' : 'fr';
  }

  private format(type: NotificationType, lang: Lang, params: Params) {
    const msg = MESSAGES[type][lang];
    const fill = (s: string) => s.replace(/\{(\w+)\}/g, (_, k) => String(params[k] ?? ''));
    return { title: fill(msg.title), body: fill(msg.body) };
  }

  private async sendExpoMessages(messages: { to: string; title: string; body: string; data: any }[]) {
    for (let i = 0; i < messages.length; i += EXPO_CHUNK_SIZE) {
      const chunk = messages.slice(i, i + EXPO_CHUNK_SIZE);
      try {
        const response = await fetch(EXPO_PUSH_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify(
            chunk.map((m) => ({ ...m, sound: 'default', channelId: 'default', priority: 'high' })),
          ),
        });
        const result = await response.json();
        const tickets: any[] = result?.data ?? [];

        const invalidTokens = tickets
          .map((ticket, idx) =>
            ticket?.status === 'error' && ticket?.details?.error === 'DeviceNotRegistered'
              ? chunk[idx].to
              : null,
          )
          .filter((t): t is string => !!t);

        if (invalidTokens.length > 0) {
          await this.prisma.user.updateMany({
            where: { pushToken: { in: invalidTokens } },
            data: { pushToken: null },
          });
          this.logger.log(`🧹 ${invalidTokens.length} push token(s) invalide(s) supprimé(s)`);
        }
      } catch (error) {
        this.logger.error(`❌ Envoi push échoué: ${error.message}`);
      }
    }
  }

  /**
   * Enregistre la notification en DB (toujours) et envoie un push (si demandé,
   * si l'utilisateur a un token et n'a pas désactivé les notifications).
   * Ne lève jamais d'erreur : une notification ne doit pas faire échouer l'action métier.
   */
  private async notify(
    userIds: number[],
    type: NotificationType,
    params: Params,
    data: Record<string, any>,
    push = true,
  ) {
    if (userIds.length === 0) return;

    try {
      const users = await this.prisma.user.findMany({
        where: { id: { in: userIds } },
        select: { id: true, language: true, pushToken: true, notificationsEnabled: true },
      });

      const payload = { ...data, type };
      const prepared = users.map((u) => ({
        user: u,
        ...this.format(type, this.normalizeLang(u.language), params),
      }));

      await this.prisma.notification.createMany({
        data: prepared.map((p) => ({
          userId: p.user.id,
          title: p.title,
          body: p.body,
          data: payload,
        })),
      });

      if (!push) return;

      const messages = prepared
        .filter((p) => p.user.pushToken && p.user.notificationsEnabled)
        .map((p) => ({ to: p.user.pushToken as string, title: p.title, body: p.body, data: payload }));

      if (messages.length > 0) {
        await this.sendExpoMessages(messages);
      }
    } catch (error) {
      this.logger.error(`❌ Notification ${type} échouée: ${error.message}`);
    }
  }

  // ======================================================
  // 📥 Notifications en DB (consultation dans l'app)
  // ======================================================

  async getUserNotifications(userId: number) {
    return this.prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  async getUnreadCount(userId: number) {
    const count = await this.prisma.notification.count({ where: { userId, read: false } });
    return { count };
  }

  async markAsRead(notificationId: number, userId: number) {
    return this.prisma.notification.updateMany({
      where: { id: notificationId, userId },
      data: { read: true },
    });
  }

  async markAllAsRead(userId: number) {
    return this.prisma.notification.updateMany({
      where: { userId, read: false },
      data: { read: true },
    });
  }

  async deleteAll(userId: number) {
    return this.prisma.notification.deleteMany({ where: { userId } });
  }

  // ======================================================
  // 🔔 Événements
  // ======================================================

  async notifyInvitationReceived(inviteeId: number, inviterName: string, groupName: string, groupId: number) {
    await this.notify([inviteeId], NotificationType.INVITATION_RECEIVED, { name: inviterName, group: groupName }, { groupId });
  }

  async notifyInvitationAccepted(inviterId: number, inviteeName: string, groupName: string, groupId: number) {
    await this.notify([inviterId], NotificationType.INVITATION_ACCEPTED, { name: inviteeName, group: groupName }, { groupId });
  }

  async notifyInvitationDeclined(inviterId: number, inviteeName: string, groupName: string, groupId: number) {
    await this.notify([inviterId], NotificationType.INVITATION_DECLINED, { name: inviteeName, group: groupName }, { groupId }, false);
  }

  async notifyNewGroupStory(memberIds: number[], authorName: string, groupName: string, storyId: number, groupId: number) {
    await this.notify(memberIds, NotificationType.NEW_GROUP_STORY, { name: authorName, group: groupName }, { storyId, groupId });
  }

  async notifyStoryFavorited(storyOwnerId: number, userName: string, storyTitle: string, storyId: number) {
    await this.notify([storyOwnerId], NotificationType.STORY_FAVORITED, { name: userName, story: storyTitle }, { storyId }, false);
  }

  async notifyStoryReady(userId: number, storyTitle: string, storyId: number) {
    await this.notify([userId], NotificationType.STORY_READY, { story: storyTitle }, { storyId });
  }

  async notifyStoryFailed(userId: number, storyTitle: string, storyId: number) {
    await this.notify([userId], NotificationType.STORY_FAILED, { story: storyTitle }, { storyId });
  }

  async notifyCoinsCredited(userId: number, count: number) {
    await this.notify([userId], NotificationType.COINS_CREDITED, { count }, {});
  }
}
