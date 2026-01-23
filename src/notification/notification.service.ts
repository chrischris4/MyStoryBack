import { Injectable } from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';

export enum NotificationType {
  INVITATION_RECEIVED = 'INVITATION_RECEIVED',
  INVITATION_ACCEPTED = 'INVITATION_ACCEPTED',
  INVITATION_DECLINED = 'INVITATION_DECLINED',
  NEW_GROUP_STORY = 'NEW_GROUP_STORY',
  STORY_FAVORITED = 'STORY_FAVORITED',
}

@Injectable()
export class NotificationService {
  constructor(private prisma: PrismaService) {}

  // Sauvegarder le token push du user
  async registerPushToken(userId: number, pushToken: string) {
    return this.prisma.user.update({
      where: { id: userId },
      data: { pushToken },
    });
  }

  // Envoyer une notification à un user
  async sendPushNotification(
    userId: number,
    title: string,
    body: string,
    data?: Record<string, any>,
  ) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { pushToken: true },
    });

    if (!user?.pushToken) return null;

    const message = {
      to: user.pushToken,
      sound: 'default',
      title,
      body,
      data: data || {},
    };

    const response = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(message),
    });

    return response.json();
  }

  // Envoyer à plusieurs users
  async sendPushNotificationToMany(
    userIds: number[],
    title: string,
    body: string,
    data?: Record<string, any>,
  ) {
    const users = await this.prisma.user.findMany({
      where: { id: { in: userIds } },
      select: { pushToken: true },
    });

    const tokens = users
      .map((u) => u.pushToken)
      .filter((token): token is string => !!token);

    if (tokens.length === 0) return null;

    const messages = tokens.map((token) => ({
      to: token,
      sound: 'default',
      title,
      body,
      data: data || {},
    }));

    const response = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(messages),
    });

    return response.json();
  }

  // ======================================================
  // 📥 Notifications en DB (pour consultation dans l'app)
  // ======================================================

  async saveNotification(
    userId: number,
    title: string,
    body: string,
    data?: Record<string, any>,
  ) {
    return this.prisma.notification.create({
      data: {
        userId,
        title,
        body,
        data: data || {},
      },
    });
  }

  async getUserNotifications(userId: number) {
    return this.prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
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

  // ======================================================
  // 🔔 PRIORITÉ HAUTE - Push + DB
  // ======================================================

  // Invitation reçue → push + DB
  async notifyInvitationReceived(
    inviteeId: number,
    inviterName: string,
    groupName: string,
    groupId: number,
  ) {
    const title = 'Nouvelle invitation';
    const body = `${inviterName} vous invite à rejoindre "${groupName}"`;
    const data = { type: NotificationType.INVITATION_RECEIVED, groupId };

    await this.saveNotification(inviteeId, title, body, data);
    await this.sendPushNotification(inviteeId, title, body, data);
  }

  // Invitation acceptée → push + DB
  async notifyInvitationAccepted(
    inviterId: number,
    inviteeName: string,
    groupName: string,
    groupId: number,
  ) {
    const title = 'Invitation acceptée';
    const body = `${inviteeName} a rejoint "${groupName}"`;
    const data = { type: NotificationType.INVITATION_ACCEPTED, groupId };

    await this.saveNotification(inviterId, title, body, data);
    await this.sendPushNotification(inviterId, title, body, data);
  }

  // Nouvelle story dans un groupe → push + DB à tous les membres
  async notifyNewGroupStory(
    memberIds: number[],
    authorName: string,
    groupName: string,
    storyId: number,
    groupId: number,
  ) {
    const title = 'Nouvelle story';
    const body = `${authorName} a ajouté une story dans "${groupName}"`;
    const data = { type: NotificationType.NEW_GROUP_STORY, storyId, groupId };

    // Sauvegarder en DB pour chaque membre
    await Promise.all(
      memberIds.map((id) => this.saveNotification(id, title, body, data)),
    );

    // Envoyer push à tous
    await this.sendPushNotificationToMany(memberIds, title, body, data);
  }

  // ======================================================
  // 📋 PRIORITÉ MOYENNE - DB seulement
  // ======================================================

  // Story ajoutée en favoris → DB seulement
  async notifyStoryFavorited(
    storyOwnerId: number,
    userName: string,
    storyTitle: string,
    storyId: number,
  ) {
    const title = 'Story ajoutée en favoris';
    const body = `${userName} a ajouté "${storyTitle}" à ses favoris`;
    const data = { type: NotificationType.STORY_FAVORITED, storyId };

    await this.saveNotification(storyOwnerId, title, body, data);
  }

  // Invitation refusée → DB seulement
  async notifyInvitationDeclined(
    inviterId: number,
    inviteeName: string,
    groupName: string,
    groupId: number,
  ) {
    const title = 'Invitation déclinée';
    const body = `${inviteeName} a décliné votre invitation pour "${groupName}"`;
    const data = { type: NotificationType.INVITATION_DECLINED, groupId };

    await this.saveNotification(inviterId, title, body, data);
  }
}
